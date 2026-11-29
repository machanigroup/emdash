import type { Kysely } from "kysely";

import { columnExists } from "../dialect-helpers.js";

/**
 * Marks images whose empty alt text is deliberate, so a decorative image is
 * told apart from one nobody has described yet.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	if (!(await columnExists(db, "media", "decorative"))) {
		await db.schema
			.alterTable("media")
			.addColumn("decorative", "integer", (col) => col.notNull().defaultTo(0))
			.execute();
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("media").dropColumn("decorative").execute();
}
