/**
 * What creating or revoking an IT dashboard token (one with deployment scopes)
 * needs besides an Admin session: a fresh sign-in to create one, and an audit
 * entry for each.
 */

import type { Kysely } from "kysely";

import { apiError } from "../api/error.js";
import type { EmDashConfig } from "../astro/integration/runtime.js";
import { AuditRepository } from "../database/repositories/audit.js";
import type { Database } from "../database/types.js";
import { getClientIp } from "./rate-limit.js";
import { getTrustedProxyHeaders } from "./trusted-proxy.js";

/** How long a sign-in counts as fresh enough to create an IT dashboard token. */
export const FRESH_SIGN_IN_MAX_AGE_MS = 5 * 60 * 1000;

export const REAUTHENTICATION_REQUIRED = "REAUTHENTICATION_REQUIRED";

/**
 * The ways of signing in that prove the person is present: a passkey, the
 * sign-in provider (`oauth`), or a magic link. A handoff from the admin
 * host, an external provider's per-request header and an adopted legacy
 * session don't.
 */
const FRESH_SIGN_IN_METHODS: ReadonlySet<string> = new Set(["passkey", "oauth", "magic_link"]);

/** Control characters and line or paragraph separators. */
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/** Token names are shown in lists and kept in the audit log, so they hold no control characters. */
export function isPrintableTokenName(name: string): boolean {
	return !UNPRINTABLE.test(name);
}

interface SessionReader {
	get(key: "user"): Promise<{ id: string; sid?: string } | undefined>;
}

/**
 * Whether the request's session started with a sign-in by `userId`, by a
 * passkey, the sign-in provider or a magic link, in the last
 * `FRESH_SIGN_IN_MAX_AGE_MS`. Signing in again (`/auth/passkey/verify`, the
 * provider's callback, or `/auth/magic-link/verify`) starts such a session.
 */
export async function signedInRecently(
	db: Kysely<Database>,
	session: SessionReader | undefined,
	userId: string,
	now = Date.now(),
): Promise<boolean> {
	const sessionUser = await session?.get("user").catch(() => undefined);
	if (!sessionUser?.sid || sessionUser.id !== userId) return false;
	const row = await db
		.selectFrom("_emdash_user_sessions")
		.select(["user_id", "method", "created_at", "revoked_at"])
		.where("id", "=", sessionUser.sid)
		.executeTakeFirst()
		.catch(() => undefined);
	if (!row || row.user_id !== userId || row.revoked_at) return false;
	if (!FRESH_SIGN_IN_METHODS.has(row.method)) return false;
	const age = now - Date.parse(row.created_at);
	return age >= 0 && age <= FRESH_SIGN_IN_MAX_AGE_MS;
}

/** The response asking the admin to sign in again first, before `action`. */
export function reauthenticationRequired(action = "create an IT dashboard token"): Response {
	return apiError(
		REAUTHENTICATION_REQUIRED,
		`Sign in again, with your passkey or your sign-in provider, to ${action}`,
		403,
	);
}

export interface DeploymentTokenAuditInput {
	action: "api_token_create" | "api_token_revoke";
	actorId: string;
	request: Request;
	config: EmDashConfig | null | undefined;
	token: { id: string; name: string; scopes: readonly string[]; expiresAt: string | null };
}

/**
 * Records who created or revoked an IT dashboard token, from which IP, and
 * the token's id, name, scopes and expiry. Never the token or its hash.
 */
export async function auditDeploymentToken(
	db: Kysely<Database>,
	input: DeploymentTokenAuditInput,
): Promise<void> {
	await new AuditRepository(db).log({
		actorId: input.actorId,
		actorIp: getClientIp(input.request, getTrustedProxyHeaders(input.config)) ?? undefined,
		actorToken: null,
		action: input.action,
		resourceType: "api_token",
		resourceId: input.token.id,
		details: {
			name: input.token.name,
			scopes: [...input.token.scopes],
			expiresAt: input.token.expiresAt,
		},
		status: "success",
	});
}
