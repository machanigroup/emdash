import type { Kysely } from "kysely";

import { columnExists } from "../dialect-helpers.js";

/**
 * Records which API or OAuth token made a change: its id, and the name a PAT
 * had then, so the entry stays readable after the token is revoked.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	for (const column of ["actor_token_id", "actor_token_name"]) {
		// oxlint-disable-next-line no-await-in-loop -- two columns, each added once
		if (!(await columnExists(db, "audit_logs", column))) {
			// oxlint-disable-next-line no-await-in-loop -- see above
			await db.schema.alterTable("audit_logs").addColumn(column, "text").execute();
		}
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("audit_logs").dropColumn("actor_token_name").execute();
	await db.schema.alterTable("audit_logs").dropColumn("actor_token_id").execute();
}
