import type { Kysely } from "kysely";

import { columnExists } from "../dialect-helpers.js";

/**
 * Lets an entry stay indexable while being left out of the sitemap. Entries
 * without an SEO row, and existing rows, stay listed.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	if (!(await columnExists(db, "_emdash_seo", "seo_no_sitemap"))) {
		await db.schema
			.alterTable("_emdash_seo")
			.addColumn("seo_no_sitemap", "integer", (col) => col.notNull().defaultTo(0))
			.execute();
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_seo").dropColumn("seo_no_sitemap").execute();
}
