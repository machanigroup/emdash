import { type Kysely, sql } from "kysely";

import { columnExists } from "../../database/dialect-helpers.js";

/** Invitations made before invitations expired get a week from now. */
const BACKFILL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function up(db: Kysely<unknown>): Promise<void> {
	if (!(await columnExists(db, "_emdash_org_invites", "expires_at"))) {
		await db.schema.alterTable("_emdash_org_invites").addColumn("expires_at", "text").execute();
	}
	const expiresAt = new Date(Date.now() + BACKFILL_TTL_MS).toISOString();
	await sql`
		UPDATE _emdash_org_invites SET expires_at = ${expiresAt} WHERE expires_at IS NULL
	`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_org_invites").dropColumn("expires_at").execute();
}
