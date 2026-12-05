/**
 * What creating or revoking an IT dashboard token (one with deployment scopes)
 * needs besides an Admin session: a fresh passkey confirmation to create one,
 * and an audit entry for each.
 */

import type { Kysely } from "kysely";

import { apiError } from "../api/error.js";
import type { EmDashConfig } from "../astro/integration/runtime.js";
import { AuditRepository } from "../database/repositories/audit.js";
import type { Database } from "../database/types.js";
import { getClientIp } from "./rate-limit.js";
import { getTrustedProxyHeaders } from "./trusted-proxy.js";

/** How long after signing in with a passkey that sign-in counts as a fresh confirmation. */
export const PASSKEY_CONFIRMATION_MAX_AGE_MS = 5 * 60 * 1000;

export const PASSKEY_CONFIRMATION_REQUIRED = "PASSKEY_CONFIRMATION_REQUIRED";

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
 * Whether the request's session started with a passkey sign-in by `userId` in
 * the last `PASSKEY_CONFIRMATION_MAX_AGE_MS`. Confirming with a passkey
 * (`/auth/passkey/verify`) starts such a session.
 */
export async function passkeyConfirmedRecently(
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
	if (!row || row.user_id !== userId || row.revoked_at || row.method !== "passkey") return false;
	const age = now - Date.parse(row.created_at);
	return age >= 0 && age <= PASSKEY_CONFIRMATION_MAX_AGE_MS;
}

/** The response asking the admin to confirm with their passkey first. */
export function passkeyConfirmationRequired(): Response {
	return apiError(
		PASSKEY_CONFIRMATION_REQUIRED,
		"Confirm it's you with your passkey to create an IT dashboard token",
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
