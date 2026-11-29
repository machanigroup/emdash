import { sql, type Kysely } from "kysely";

import { columnExists, listTablesLike } from "../dialect-helpers.js";

const CONTENT_TABLE = /^ec_[a-z][a-z0-9_]*$/;

/**
 * Migration: remember which revisions were published.
 *
 * Adds `published_at` to `revisions`: when the revision first went live, or
 * NULL for one that never did. Revision pruning keeps every revision with a
 * value, so any earlier published version can be opened and restored.
 *
 * Earlier publishes left no record, so only each entry's current live revision
 * is backfilled. When it went live is unknown, so it takes the time the
 * revision was saved.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	if (!(await columnExists(db, "revisions", "published_at"))) {
		await db.schema.alterTable("revisions").addColumn("published_at", "text").execute();
	}

	for (const tableName of await listTablesLike(db, "ec_%")) {
		if (!CONTENT_TABLE.test(tableName)) continue;
		// oxlint-disable-next-line no-await-in-loop -- one table at a time
		if (!(await columnExists(db, tableName, "live_revision_id"))) continue;
		const collection = tableName.slice("ec_".length);
		// oxlint-disable-next-line no-await-in-loop -- one table at a time
		await sql`
			UPDATE revisions
			SET published_at = created_at
			WHERE collection = ${collection}
			AND published_at IS NULL
			AND id IN (
				SELECT live_revision_id FROM ${sql.ref(tableName)}
				WHERE live_revision_id IS NOT NULL
			)
		`.execute(db);
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	if (await columnExists(db, "revisions", "published_at")) {
		await db.schema.alterTable("revisions").dropColumn("published_at").execute();
	}
}
