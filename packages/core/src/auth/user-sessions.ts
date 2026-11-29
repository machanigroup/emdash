/**
 * Server-side records of sign-in sessions.
 *
 * The Astro session holds the user id and the id of one row in
 * `_emdash_user_sessions`. The row carries what the cookie can't: when and
 * how the session started, where from, when it was last used, and whether it
 * was revoked. A request whose row is missing, revoked, past its lifetime, or
 * idle for too long is treated as signed out.
 */

import type { Kysely } from "kysely";
import { ulid } from "ulidx";

import { after } from "../after.js";
import type { EmDashConfig } from "../astro/integration/runtime.js";
import type { Database } from "../database/types.js";
import { isMissingTableError } from "../utils/db-errors.js";
import { getClientIp } from "./rate-limit.js";
import { getTrustedProxyHeaders } from "./trusted-proxy.js";

export const DEFAULT_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;

/** How often a session's last-used time is written, so active sessions don't write on every request. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** Revoked and expired rows are kept this long so recent sign-ins stay visible to admins. */
const RETAIN_ENDED_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_USER_AGENT_LENGTH = 512;

export type SessionMethod = "passkey" | "oauth" | "magic_link" | "handoff" | "external" | "legacy";

/** Who must use a passkey before the admin and its API accept their session. */
export type SecondFactorPolicy = "off" | "admins" | "everyone";

export interface SessionPolicy {
	maxAgeMs: number;
	idleTimeoutMs: number;
	secondFactor: SecondFactorPolicy;
}

export function sessionPolicy(
	config: Pick<EmDashConfig, "sessions"> | null | undefined,
): SessionPolicy {
	const sessions = config?.sessions;
	return {
		maxAgeMs: (sessions?.maxAgeSeconds ?? DEFAULT_SESSION_MAX_AGE_SECONDS) * 1000,
		idleTimeoutMs: (sessions?.idleTimeoutSeconds ?? DEFAULT_SESSION_IDLE_TIMEOUT_SECONDS) * 1000,
		secondFactor: sessions?.secondFactor ?? (sessions?.adminSecondFactor ? "admins" : "off"),
	};
}

/** Whether the policy asks this user to confirm a sign-in made another way with a passkey. */
export function secondFactorApplies(policy: SessionPolicy, isAdmin: boolean): boolean {
	return policy.secondFactor === "everyone" || (policy.secondFactor === "admins" && isAdmin);
}

/**
 * Whether a sign-in method proves possession of a passkey. A handoff is
 * issued only to an admin-host session that already passed its checks, and an
 * external provider enforces its own factors.
 */
export function isSecondFactorMethod(method: SessionMethod): boolean {
	return method === "passkey" || method === "handoff" || method === "external";
}

export interface RequestDetails {
	ip: string | null;
	userAgent: string | null;
}

export function requestDetails(
	request: Request | undefined,
	config: EmDashConfig | null | undefined,
): RequestDetails {
	if (!request) return { ip: null, userAgent: null };
	const userAgent = request.headers.get("user-agent")?.slice(0, MAX_USER_AGENT_LENGTH) ?? null;
	return { ip: getClientIp(request, getTrustedProxyHeaders(config)), userAgent };
}

/**
 * Records a new session and returns its id, or null when the sessions table
 * doesn't exist yet (migrations not applied), in which case the session is
 * untracked.
 */
export async function createUserSession(
	db: Kysely<Database>,
	input: {
		userId: string;
		method: SessionMethod;
		details?: RequestDetails;
		policy: SessionPolicy;
		now?: number;
	},
): Promise<string | null> {
	const now = input.now ?? Date.now();
	const id = ulid(now);
	const timestamp = new Date(now).toISOString();
	try {
		await db
			.insertInto("_emdash_user_sessions")
			.values({
				id,
				user_id: input.userId,
				method: input.method,
				second_factor: isSecondFactorMethod(input.method) ? 1 : 0,
				ip: input.details?.ip ?? null,
				user_agent: input.details?.userAgent ?? null,
				created_at: timestamp,
				last_seen_at: timestamp,
				expires_at: new Date(now + input.policy.maxAgeMs).toISOString(),
				revoked_at: null,
			})
			.execute();
	} catch (error) {
		if (isMissingTableError(error)) return null;
		throw error;
	}
	if (Math.random() < 0.01) {
		after(async () => {
			try {
				await pruneUserSessions(db, now);
			} catch (error) {
				console.error("[user-sessions] pruning ended sessions failed:", error);
			}
		});
	}
	return id;
}

export type SessionCheck =
	| { status: "valid"; id: string | null; secondFactor: boolean }
	| { status: "invalid"; reason: "unknown" | "revoked" | "expired" | "idle" };

/**
 * Checks a session record against the policy and records the request as the
 * session's latest use. `id: null` in a valid result means the sessions
 * table doesn't exist yet.
 */
export async function checkUserSession(
	db: Kysely<Database>,
	sessionId: string,
	userId: string,
	policy: SessionPolicy,
	now = Date.now(),
): Promise<SessionCheck> {
	let row;
	try {
		row = await db
			.selectFrom("_emdash_user_sessions")
			.select(["user_id", "second_factor", "last_seen_at", "expires_at", "revoked_at"])
			.where("id", "=", sessionId)
			.executeTakeFirst();
	} catch (error) {
		if (isMissingTableError(error)) return { status: "valid", id: null, secondFactor: false };
		throw error;
	}
	if (!row || row.user_id !== userId) return { status: "invalid", reason: "unknown" };
	if (row.revoked_at) return { status: "invalid", reason: "revoked" };
	if (Date.parse(row.expires_at) <= now) return { status: "invalid", reason: "expired" };
	const lastSeen = Date.parse(row.last_seen_at);
	if (lastSeen + policy.idleTimeoutMs <= now) return { status: "invalid", reason: "idle" };
	if (now - lastSeen >= TOUCH_INTERVAL_MS) {
		after(async () => {
			try {
				await db
					.updateTable("_emdash_user_sessions")
					.set({ last_seen_at: new Date(now).toISOString() })
					.where("id", "=", sessionId)
					.execute();
			} catch (error) {
				console.error("[user-sessions] recording session use failed:", error);
			}
		});
	}
	return { status: "valid", id: sessionId, secondFactor: row.second_factor === 1 };
}

interface SessionStore {
	get(key: "user"): Promise<{ id: string; sid?: string } | undefined>;
	set(key: "user", value: { id: string; sid?: string }): void;
}

/**
 * Checks the request's session. A session started before sessions were
 * recorded has no record id. With `adopt`, it gets a record now, so it can be
 * listed and revoked, and its lifetime starts from this request; without, it
 * is accepted as it is, with no second factor.
 */
export async function verifySessionUser(
	db: Kysely<Database>,
	session: Pick<SessionStore, "set"> | undefined,
	sessionUser: { id: string; sid?: string },
	options: { policy: SessionPolicy; details?: RequestDetails; now?: number; adopt?: boolean },
): Promise<SessionCheck> {
	if (sessionUser.sid) {
		return checkUserSession(db, sessionUser.sid, sessionUser.id, options.policy, options.now);
	}
	if (!options.adopt) return { status: "valid", id: null, secondFactor: false };
	const sid = await createUserSession(db, {
		userId: sessionUser.id,
		method: "legacy",
		details: options.details,
		policy: options.policy,
		now: options.now,
	});
	if (sid && session) session.set("user", { id: sessionUser.id, sid });
	return { status: "valid", id: sid, secondFactor: false };
}

export interface UserSessionSummary {
	id: string;
	method: string;
	secondFactor: boolean;
	ip: string | null;
	userAgent: string | null;
	createdAt: string;
	lastSeenAt: string;
	expiresAt: string;
}

/** A user's sessions that are still usable, most recently used first. */
export async function listUserSessions(
	db: Kysely<Database>,
	userId: string,
	policy: SessionPolicy,
	now = Date.now(),
): Promise<UserSessionSummary[]> {
	const rows = await db
		.selectFrom("_emdash_user_sessions")
		.selectAll()
		.where("user_id", "=", userId)
		.where("revoked_at", "is", null)
		.where("expires_at", ">", new Date(now).toISOString())
		.where("last_seen_at", ">", new Date(now - policy.idleTimeoutMs).toISOString())
		.orderBy("last_seen_at", "desc")
		.limit(100)
		.execute();
	return rows.map((row) => ({
		id: row.id,
		method: row.method,
		secondFactor: row.second_factor === 1,
		ip: row.ip,
		userAgent: row.user_agent,
		createdAt: row.created_at,
		lastSeenAt: row.last_seen_at,
		expiresAt: row.expires_at,
	}));
}

/** Records that a session's user has now proven possession of a passkey. */
export async function confirmUserSessionSecondFactor(
	db: Kysely<Database>,
	userId: string,
	sessionId: string,
): Promise<void> {
	await db
		.updateTable("_emdash_user_sessions")
		.set({ second_factor: 1 })
		.where("id", "=", sessionId)
		.where("user_id", "=", userId)
		.where("revoked_at", "is", null)
		.execute();
}

/** Revokes one of a user's sessions. Returns false when the user has no such active session. */
export async function revokeUserSession(
	db: Kysely<Database>,
	userId: string,
	sessionId: string,
	now = Date.now(),
): Promise<boolean> {
	const result = await db
		.updateTable("_emdash_user_sessions")
		.set({ revoked_at: new Date(now).toISOString() })
		.where("id", "=", sessionId)
		.where("user_id", "=", userId)
		.where("revoked_at", "is", null)
		.executeTakeFirst();
	return result.numUpdatedRows > 0n;
}

/** Revokes every active session of a user, except `exceptId`. Returns how many were revoked. */
export async function revokeUserSessions(
	db: Kysely<Database>,
	userId: string,
	options: { exceptId?: string | null; now?: number } = {},
): Promise<number> {
	let query = db
		.updateTable("_emdash_user_sessions")
		.set({ revoked_at: new Date(options.now ?? Date.now()).toISOString() })
		.where("user_id", "=", userId)
		.where("revoked_at", "is", null);
	if (options.exceptId) query = query.where("id", "!=", options.exceptId);
	try {
		const result = await query.executeTakeFirst();
		return Number(result.numUpdatedRows);
	} catch (error) {
		if (isMissingTableError(error)) return 0;
		throw error;
	}
}

/** Deletes records of sessions that ended more than 30 days ago. */
export async function pruneUserSessions(db: Kysely<Database>, now = Date.now()): Promise<number> {
	const cutoff = new Date(now - RETAIN_ENDED_MS).toISOString();
	const result = await db
		.deleteFrom("_emdash_user_sessions")
		.where((eb) => eb.or([eb("expires_at", "<", cutoff), eb("revoked_at", "<", cutoff)]))
		.executeTakeFirst();
	return Number(result.numDeletedRows);
}
