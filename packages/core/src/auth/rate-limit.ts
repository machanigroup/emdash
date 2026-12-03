/**
 * Database-backed rate limiter.
 *
 * Uses a `_emdash_rate_limits` table with composite primary key (key, window).
 * Each call to `checkRateLimit` atomically upserts a counter and returns
 * whether the request is within the allowed limit.
 *
 * Key format: `{subject}:{endpoint}` — limits are per-subject, per-endpoint.
 * The subject is the client network (see `clientNetwork`), or a salted hash
 * of it, on unauthenticated endpoints, and the user ID on endpoints that
 * require a session.
 * Window format: ISO timestamp truncated to the window size.
 */

import type { Kysely } from "kysely";
import { sql } from "kysely";

import { after } from "../after.js";
import { apiError } from "../api/error.js";
import { AuditRepository } from "../database/repositories/audit.js";
import type { Database } from "../database/types.js";
import { normalizeIPv6MappedToIPv4, parseIpv6 } from "../security/ssrf.js";

/** Loose validation for IPv4 and IPv6 addresses. */
const IP_PATTERN = /^[\da-fA-F.:]+$/;

/**
 * Result of a rate limit check.
 */
export interface RateLimitResult {
	/** Whether the request is allowed (within limit). */
	allowed: boolean;
	/** Current request count in this window. */
	count: number;
	/** Maximum requests allowed in this window. */
	limit: number;
}

/**
 * Check (and increment) the rate limit for a given subject + endpoint.
 *
 * If `subject` is null (for example, no trusted IP available), rate limiting
 * is skipped and the request is allowed. There's no meaningful key to rate
 * limit on when the subject is unknown.
 *
 * Returns whether the request is allowed. The counter is always
 * incremented — even when the limit is exceeded — so that repeated
 * abuse doesn't reset the window.
 *
 * Piggybacks cleanup of expired entries with a 1% probability
 * to prevent unbounded table growth.
 */
export async function checkRateLimit(
	db: Kysely<Database>,
	subject: string | null,
	endpoint: string,
	maxRequests: number,
	windowSeconds: number,
): Promise<RateLimitResult> {
	if (!subject) {
		return { allowed: true, count: 0, limit: maxRequests };
	}

	const windowStart = windowStartFor(windowSeconds);
	const key = `${subject}:${endpoint}`;

	// Atomic upsert: insert or increment, return current count
	const result = await sql<{ count: number }>`
		INSERT INTO _emdash_rate_limits (key, "window", count)
		VALUES (${key}, ${windowStart}, 1)
		ON CONFLICT (key, "window")
		DO UPDATE SET count = _emdash_rate_limits.count + 1
		RETURNING count
	`.execute(db);

	const count = result.rows[0]?.count ?? 1;

	// Piggyback cleanup: 1% chance per request to clean expired entries
	if (Math.random() < 0.01) {
		after(async () => {
			try {
				await cleanupExpiredRateLimits(db);
			} catch (error) {
				console.error("[rate-limit] failed to delete expired entries:", error);
			}
		});
	}

	return {
		allowed: count <= maxRequests,
		count,
		limit: maxRequests,
	};
}

function windowStartFor(windowSeconds: number, now = Date.now()): string {
	return new Date(Math.floor(now / (windowSeconds * 1000)) * windowSeconds * 1000).toISOString();
}

/** The current count for a subject and endpoint, without counting this request. */
export async function peekRateLimit(
	db: Kysely<Database>,
	subject: string | null,
	endpoint: string,
	windowSeconds: number,
): Promise<number> {
	if (!subject) return 0;
	const row = await db
		.selectFrom("_emdash_rate_limits")
		.select("count")
		.where("key", "=", `${subject}:${endpoint}`)
		.where("window", "=", windowStartFor(windowSeconds))
		.executeTakeFirst();
	return row?.count ?? 0;
}

/** Failed sign-ins are counted over this window, per client address and per account. */
export const SIGN_IN_FAILURE_WINDOW_SECONDS = 15 * 60;
/** Failures in one window after which sign-in from that address or for that account is refused. */
export const SIGN_IN_LOCKOUT_FAILURES = 20;
/** Failures in one window that raise a security alert. */
export const SIGN_IN_ALERT_FAILURES = 10;
const SIGN_IN_FAILURES = "auth/failures";

/**
 * Rate-limit subjects for a failed sign-in: the client address, and the
 * account when one is known. Accounts are keyed by a hash, so email addresses
 * aren't stored in the rate-limit table.
 */
/** A short SHA-256 hash of an account identifier such as an email, for rate-limit keys. */
export async function hashRateLimitSubject(value: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value.trim().toLowerCase()),
	);
	return [...new Uint8Array(digest)]
		.slice(0, 16)
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}

async function failureSubjects(ip: string | null, account: string | null | undefined) {
	const subjects: Array<{ subject: string; kind: "ip" | "account" }> = [];
	if (ip) subjects.push({ subject: `ip:${ip}`, kind: "ip" });
	if (account) {
		subjects.push({ subject: `account:${await hashRateLimitSubject(account)}`, kind: "account" });
	}
	return subjects;
}

/**
 * Whether sign-in is refused for the address or account after too many
 * failures in the current window.
 */
export async function isSignInLocked(
	db: Kysely<Database>,
	ip: string | null,
	account?: string | null,
): Promise<boolean> {
	for (const { subject } of await failureSubjects(ip, account)) {
		// oxlint-disable-next-line no-await-in-loop -- at most two subjects
		const count = await peekRateLimit(
			db,
			subject,
			SIGN_IN_FAILURES,
			SIGN_IN_FAILURE_WINDOW_SECONDS,
		);
		if (count >= SIGN_IN_LOCKOUT_FAILURES) return true;
	}
	return false;
}

/**
 * Counts a failed sign-in against the address and the account. When either
 * reaches {@link SIGN_IN_ALERT_FAILURES} in a window, logs a
 * `[emdash:security]` warning and records a `security_alert` in the audit
 * log, once per window.
 */
export async function recordSignInFailure(
	db: Kysely<Database>,
	input: { ip: string | null; account?: string | null; endpoint: string },
): Promise<void> {
	for (const { subject, kind } of await failureSubjects(input.ip, input.account)) {
		// oxlint-disable-next-line no-await-in-loop -- at most two subjects
		const { count } = await checkRateLimit(
			db,
			subject,
			SIGN_IN_FAILURES,
			SIGN_IN_LOCKOUT_FAILURES,
			SIGN_IN_FAILURE_WINDOW_SECONDS,
		);
		if (count !== SIGN_IN_ALERT_FAILURES) continue;
		console.warn(
			`[emdash:security] ${count} failed sign-ins in ${SIGN_IN_FAILURE_WINDOW_SECONDS / 60} minutes for one ${kind}`,
			{ endpoint: input.endpoint, ip: input.ip },
		);
		try {
			// oxlint-disable-next-line no-await-in-loop -- once per window
			await new AuditRepository(db).log({
				action: "security_alert",
				actorIp: input.ip ?? undefined,
				resourceType: "sign_in",
				resourceId: input.endpoint,
				details: { reason: "repeated_sign_in_failures", subject: kind, failures: count },
				status: "failure",
			});
		} catch (error) {
			console.error("[emdash:security] recording the alert failed:", error);
		}
	}
}

interface MemoryWindow {
	start: number;
	count: number;
}

const MEMORY_LIMITS_KEY = Symbol.for("emdash:memory-rate-limits");
const MEMORY_LIMITS_MAX_KEYS = 10_000;

function memoryWindows(): Map<string, MemoryWindow> {
	const store = globalThis as Record<symbol, unknown>;
	let windows = store[MEMORY_LIMITS_KEY];
	if (!(windows instanceof Map)) {
		windows = new Map<string, MemoryWindow>();
		store[MEMORY_LIMITS_KEY] = windows;
	}
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- private globalThis slot, written only here
	return windows as Map<string, MemoryWindow>;
}

/**
 * A rate limit kept in this worker's memory, for high-volume public routes
 * where a database write per request would cost too much. Each worker
 * instance counts on its own, so the limit is per instance, not global.
 */
export function checkMemoryRateLimit(
	subject: string | null,
	endpoint: string,
	maxRequests: number,
	windowSeconds: number,
	now = Date.now(),
): RateLimitResult {
	if (!subject) return { allowed: true, count: 0, limit: maxRequests };
	const windows = memoryWindows();
	const key = `${subject}:${endpoint}`;
	const windowMs = windowSeconds * 1000;
	let entry = windows.get(key);
	if (!entry || now - entry.start >= windowMs) {
		if (!entry && windows.size >= MEMORY_LIMITS_MAX_KEYS) {
			for (const [staleKey, stale] of windows) {
				if (now - stale.start >= windowMs) windows.delete(staleKey);
			}
			if (windows.size >= MEMORY_LIMITS_MAX_KEYS) {
				const oldest = windows.keys().next().value;
				if (oldest !== undefined) windows.delete(oldest);
			}
		}
		entry = { start: now, count: 0 };
		windows.set(key, entry);
	}
	entry.count++;
	return { allowed: entry.count <= maxRequests, count: entry.count, limit: maxRequests };
}

/**
 * Build a 429 Too Many Requests response with standard headers.
 */
export function rateLimitResponse(retryAfterSeconds: number): Response {
	const response = apiError("RATE_LIMITED", "Too many requests. Please try again later.", 429);
	response.headers.set("Retry-After", String(retryAfterSeconds));
	return response;
}

/**
 * Extract client IP from a Request.
 *
 * Resolution order:
 * 1. `CF-Connecting-IP` — trusted only when the Cloudflare `cf` object is
 *    present. CF edge overwrites any client-supplied value, so this is the
 *    cryptographically trustworthy path on Workers. Operator-declared
 *    trusted headers cannot override it.
 * 2. `X-Forwarded-For` (first entry) — trusted only when the `cf` object
 *    is present (CF sets this reliably).
 * 3. Operator-declared trusted proxy headers (ordered list) — used as a
 *    fallback for non-CF deployments behind a reverse proxy the operator
 *    controls. Also applies as a fill-in on CF when the CF headers are
 *    absent (e.g. internal cron handlers).
 * 4. `null` — no trusted IP available. Callers must handle this gracefully
 *    (e.g. skip rate limiting).
 *
 * Pass `trustedHeaders` from `getTrustedProxyHeaders(emdash.config)` so
 * self-hosted non-CF deployments can opt into reading a specific header.
 *
 * Aligned with `extractRequestMeta` in `plugins/request-meta.ts`.
 */
export function getClientIp(request: Request, trustedHeaders: string[] = []): string | null {
	const headers = request.headers;
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- CF Workers runtime shape
	const cf = (request as unknown as { cf?: Record<string, unknown> }).cf;

	// On Cloudflare, prefer the cryptographically trustworthy headers. An
	// attacker can't spoof these — the CF edge strips/overwrites them.
	if (cf) {
		const cfIp = headers.get("cf-connecting-ip")?.trim();
		if (cfIp && IP_PATTERN.test(cfIp)) {
			return cfIp;
		}

		const xff = headers.get("x-forwarded-for");
		if (xff) {
			const first = xff.split(",")[0]?.trim();
			if (first && IP_PATTERN.test(first)) {
				return first;
			}
		}
	}

	// Fall through to operator-declared trusted headers. On CF this fills
	// in when the CF headers are absent; off-CF it's the primary source.
	for (const name of trustedHeaders) {
		const value = readIpFromHeader(headers, name);
		if (value) return value;
	}

	return null;
}

/**
 * Reduce a client IP to the part that identifies one client.
 *
 * An IPv6 client is assigned at least a /64 and can send from any address
 * in it, so IPv6 addresses are reduced to their /64 network. Addresses that
 * embed an IPv4 address (such as `::ffff:a.b.c.d`) become that IPv4
 * address. IPv4 addresses and anything unparseable are returned unchanged.
 */
export function clientNetwork(ip: string): string {
	const groups = parseIpv6(ip);
	if (groups === null) return ip;
	const hex = groups.map((group) => group.toString(16));
	return normalizeIPv6MappedToIPv4(hex.join(":")) ?? `${hex.slice(0, 4).join(":")}::/64`;
}

/**
 * Rate limit subject for the client that sent a request: `getClientIp`
 * reduced by `clientNetwork`, or `null` when no trusted IP is available.
 */
export function getClientNetwork(request: Request, trustedHeaders: string[] = []): string | null {
	const ip = getClientIp(request, trustedHeaders);
	return ip === null ? null : clientNetwork(ip);
}

/**
 * Read an IP from an operator-declared trusted header. XFF-style headers
 * are parsed as comma-separated lists and the first entry is used.
 */
function readIpFromHeader(headers: Headers, name: string): string | null {
	const value = headers.get(name);
	if (!value) return null;
	if (name.toLowerCase().endsWith("forwarded-for")) {
		const first = value.split(",")[0]?.trim();
		if (!first) return null;
		return IP_PATTERN.test(first) ? first : null;
	}
	const trimmed = value.trim();
	if (!trimmed) return null;
	return IP_PATTERN.test(trimmed) ? trimmed : null;
}

/**
 * Delete expired rate limit entries.
 *
 * Entries with a window timestamp older than `maxAgeSeconds` are removed.
 * Safe to call periodically (e.g., from cron cleanup or on-request piggyback).
 */
export async function cleanupExpiredRateLimits(
	db: Kysely<Database>,
	maxAgeSeconds = 3600,
): Promise<number> {
	const cutoff = new Date(Date.now() - maxAgeSeconds * 1000).toISOString();

	const result = await sql`
		DELETE FROM _emdash_rate_limits WHERE "window" < ${cutoff}
	`.execute(db);

	return Number(result.numAffectedRows ?? 0);
}
