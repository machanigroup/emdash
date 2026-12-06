/**
 * Audit entries for passkeys added to or removed from an account.
 */

import type { Kysely } from "kysely";

import type { EmDashConfig } from "../astro/integration/runtime.js";
import { AuditRepository } from "../database/repositories/audit.js";
import type { Database } from "../database/types.js";
import { getClientIp } from "./rate-limit.js";
import { getTrustedProxyHeaders } from "./trusted-proxy.js";

export interface PasskeyAuditInput {
	action: "passkey_add" | "passkey_remove";
	actorId: string;
	request: Request;
	config: EmDashConfig | null | undefined;
	passkey: { id: string; name: string | null };
}

/** Records who added or removed a passkey, from which IP, and the passkey's id and name. */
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
