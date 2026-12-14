import type { Kysely } from "kysely";

import { checkRateLimit } from "../auth/rate-limit.js";
import { requireScope } from "../auth/scopes.js";
import type { Database } from "../database/types.js";
import type { ControlPlaneDatabase } from "../multisite/types.js";
import { apiError, unwrapResult } from "./error.js";
import type { ApiResult } from "./types.js";

/**
 * Per-caller limits on the invitation API, besides the invitation email
 * limits: writes per minute and per hour, and reads per minute.
 */
export const INVITATION_API_LIMITS = {
	writesPerMinute: 60,
	writesPerHour: 600,
	readsPerMinute: 120,
};

/** How long an `Idempotency-Key` answer is kept. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,100}$/;

/** Who is calling: the token, or the signed-in person for a session. */
export function invitationCaller(locals: { tokenId?: string; user?: { id: string } }): string {
	return locals.tokenId ? `token:${locals.tokenId}` : `user:${locals.user?.id ?? "anonymous"}`;
}

function secondsLeft(windowSeconds: number): number {
	return Math.max(1, windowSeconds - (Math.floor(Date.now() / 1000) % windowSeconds));
}

function rateLimited(retryAfter: number, scope: string): Response {
	const response = apiError("RATE_LIMITED", "Too many invitation requests. Try again later.", 429, {
		retryAfter,
		scope,
	});
	response.headers.set("Retry-After", String(retryAfter));
	return response;
}

/** Counts one call against the caller's limits; the 429 to return when it is over one. */
export async function invitationRateLimit(
	accounts: Kysely<Database>,
	caller: string,
	kind: "read" | "write",
): Promise<Response | null> {
	if (kind === "read") {
		const minute = await checkRateLimit(
			accounts,
			caller,
			"invitations:read:minute",
			INVITATION_API_LIMITS.readsPerMinute,
			60,
		);
		return minute.allowed ? null : rateLimited(secondsLeft(60), "minute");
	}
	const minute = await checkRateLimit(
		accounts,
		caller,
		"invitations:write:minute",
		INVITATION_API_LIMITS.writesPerMinute,
		60,
	);
	if (!minute.allowed) return rateLimited(secondsLeft(60), "minute");
	const hour = await checkRateLimit(
		accounts,
		caller,
		"invitations:write:hour",
		INVITATION_API_LIMITS.writesPerHour,
		3600,
	);
	return hour.allowed ? null : rateLimited(secondsLeft(3600), "hour");
}

/** A handler result as a response, with `Retry-After` when it was rate limited. */
export function invitationResponse<T>(result: ApiResult<T>, successStatus = 200): Response {
	const response = unwrapResult(result, successStatus);
	if (!result.success) {
		const retryAfter = result.error.details?.retryAfter;
		if (typeof retryAfter === "number") response.headers.set("Retry-After", String(retryAfter));
	}
	response.headers.set("Cache-Control", "private, no-store");
	return response;
}

/** Grants need the `multisite:access` scope too. */
export function requireAccessScope(
	locals: { tokenScopes?: string[] },
	body: { grants?: unknown[]; grantsMode?: string },
): Response | null {
	if (!body.grants?.length && body.grantsMode !== "replace") return null;
	return requireScope(locals, "multisite:access");
}

async function hashOf(text: string): Promise<string> {
	const digest = new Uint8Array(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
	);
	return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Runs a write once per `Idempotency-Key`: a retry with the same key and the
 * same request gets the first answer again, kept for 24 hours; the same key
 * with a different request is refused. Without a key it just runs. Server
 * errors and 429s aren't kept, so they can be retried.
 */
export async function withIdempotency(
	db: Kysely<ControlPlaneDatabase>,
	request: Request,
	caller: string,
	fingerprint: string,
	run: () => Promise<Response>,
): Promise<Response> {
	const key = request.headers.get("Idempotency-Key");
	if (key === null) return run();
	if (!IDEMPOTENCY_KEY.test(key)) {
		return apiError("VALIDATION_ERROR", "Idempotency-Key must be 1 to 100 visible characters", 400);
	}
	const requestHash = await hashOf(fingerprint);
	const since = new Date(Date.now() - IDEMPOTENCY_TTL_MS).toISOString();
	const kept = await db
		.selectFrom("_emdash_invitation_requests")
		.select(["request_hash", "status", "body", "created_at"])
		.where("caller", "=", caller)
		.where("idempotency_key", "=", key)
		.executeTakeFirst();
	if (kept && kept.created_at > since) {
		if (kept.request_hash !== requestHash) {
			return apiError(
				"IDEMPOTENCY_KEY_REUSED",
				"This Idempotency-Key was used for a different request",
				422,
			);
		}
		return new Response(kept.body, {
			status: kept.status,
			headers: {
				"Content-Type": "application/json",
				"Cache-Control": "private, no-store",
				"Idempotent-Replayed": "true",
			},
		});
	}
	const response = await run();
	if (response.status < 500 && response.status !== 429) {
		const body = await response.clone().text();
		await db
			.deleteFrom("_emdash_invitation_requests")
			.where((eb) =>
				eb.or([
					eb("created_at", "<=", since),
					eb.and([eb("caller", "=", caller), eb("idempotency_key", "=", key)]),
				]),
			)
			.execute();
		await db
			.insertInto("_emdash_invitation_requests")
			.values({
				caller,
				idempotency_key: key,
				request_hash: requestHash,
				status: response.status,
				body,
				created_at: new Date().toISOString(),
			})
			.onConflict((oc) => oc.columns(["caller", "idempotency_key"]).doNothing())
			.execute();
	}
	return response;
}
