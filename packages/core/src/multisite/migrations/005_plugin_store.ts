import type { Kysely } from "kysely";

import { currentTimestamp } from "../../database/dialect-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_plugin_store_settings")
		.ifNotExists()
		.addColumn("name", "text", (col) => col.primaryKey())
		.addColumn("value", "text", (col) => col.notNull())
		.addColumn("updated_by", "text")
		.addColumn("updated_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.execute();

	await db.schema
		.createTable("_emdash_plugin_store_repos")
		.ifNotExists()
		.addColumn("repo", "text", (col) => col.primaryKey())
		.addColumn("added_by", "text")
		.addColumn("added_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.execute();

	await db.schema
		.createTable("_emdash_plugin_store_listings")
		.ifNotExists()
		.addColumn("slug", "text", (col) => col.primaryKey())
		.addColumn("repo", "text", (col) => col.notNull())
		.addColumn("name", "text")
		.addColumn("description", "text")
		.addColumn("latest_version", "text")
		.addColumn("tag", "text")
		.addColumn("release_url", "text")
		.addColumn("release_notes", "text")
		.addColumn("published_at", "text")
		.addColumn("capabilities", "text")
		.addColumn("bundle_sha256", "text")
		.addColumn("error", "text")
		.addColumn("approved", "integer", (col) => col.notNull().defaultTo(0))
		.addColumn("approved_by", "text")
		.addColumn("approved_at", "text")
		.addColumn("checked_at", "text")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_plugin_store_listings").ifExists().execute();
	await db.schema.dropTable("_emdash_plugin_store_repos").ifExists().execute();
	await db.schema.dropTable("_emdash_plugin_store_settings").ifExists().execute();
}
