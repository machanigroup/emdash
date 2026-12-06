/**
 * Audit entries for passkeys added to or removed from an account, and for attempts the
 * fresh sign-in check refused.
 */

import type { Kysely } from "kysely";

import type { EmDashConfig } from "../astro/integration/runtime.js";
import { AuditRepository } from "../database/repositories/audit.js";
import type { Database } from "../database/types.js";
import { reauthenticationRequired } from "./deployment-token-guard.js";
import { getClientIp } from "./rate-limit.js";
import { getTrustedProxyHeaders } from "./trusted-proxy.js";

export type PasskeyAuditAction = "passkey_add" | "passkey_remove";

export interface PasskeyAuditInput {
	action: PasskeyAuditAction;
	actorId: string;
	request: Request;
	config: EmDashConfig | null | undefined;
	passkey: { id: string; name: string | null };
}

/**
 * Records who added or removed a passkey, from which IP, and the passkey's id and name.
 * Pass the transaction that saves the passkey change, so both are saved or neither is.
 */
export async function auditPasskey(db: Kysely<Database>, input: PasskeyAuditInput): Promise<void> {
	await new AuditRepository(db).log({
		actorId: input.actorId,
		actorIp: getClientIp(input.request, getTrustedProxyHeaders(input.config)) ?? undefined,
		actorToken: null,
		action: input.action,
		resourceType: "passkey",
		resourceId: input.passkey.id,
		details: { name: input.passkey.name },
		status: "success",
	});
}

export interface RefusedPasskeyChangeInput {
	action: PasskeyAuditAction;
	actorId: string;
	request: Request;
	config: EmDashConfig | null | undefined;
	/** The passkey someone tried to remove. Adding has none yet. */
	passkeyId?: string;
}

/**
 * Answers a passkey change from a session without a recent sign-in with
 * `REAUTHENTICATION_REQUIRED`, and records the refused attempt (status `denied`) so a
 * stolen session's tries show up in the audit log. A failed audit write doesn't change the
 * answer.
 */
export async function refusePasskeyChange(
	db: Kysely<Database>,
	input: RefusedPasskeyChangeInput,
): Promise<Response> {
	try {
		await new AuditRepository(db).log({
			actorId: input.actorId,
			actorIp: getClientIp(input.request, getTrustedProxyHeaders(input.config)) ?? undefined,
			actorToken: null,
			action: input.action,
			resourceType: "passkey",
			resourceId: input.passkeyId,
			details: { reason: "reauthentication_required" },
			status: "denied",
		});
	} catch (error) {
		console.error("Failed to audit a refused passkey change:", error);
	}
	return reauthenticationRequired(
		input.action === "passkey_add" ? "add a passkey" : "remove a passkey",
	);
}
