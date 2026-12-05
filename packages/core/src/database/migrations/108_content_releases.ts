import type { Kysely } from "kysely";

/**
 * Content releases: a named group of entries whose pending changes publish
 * together. Timestamps carry no column default: handlers write ISO 8601
 * strings.
 *
 * An item's `previous_*` columns record what was live before the release
 * published it, so a revert can put it back.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_releases")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("name", "text", (col) => col.notNull())
		.addColumn("description", "text")
		.addColumn("release_type", "text", (col) => col.notNull())
		.addColumn("scheduled_at", "text")
		.addColumn("status", "text", (col) => col.notNull())
		.addColumn("last_error", "text")
		.addColumn("created_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("created_at", "text", (col) => col.notNull())
		.addColumn("updated_at", "text", (col) => col.notNull())
		.addColumn("published_at", "text")
		.addColumn("published_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("reverted_at", "text")
		.addColumn("reverted_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.execute();

	await db.schema
		.createIndex("idx_releases_status_scheduled")
		.ifNotExists()
		.on("_emdash_releases")
		.columns(["status", "scheduled_at"])
		.execute();
	await db.schema
		.createIndex("idx_releases_updated_at")
		.ifNotExists()
		.on("_emdash_releases")
		.columns(["updated_at", "id"])
		.execute();
	for (const column of ["created_by", "published_by", "reverted_by"]) {
		await db.schema
			.createIndex(`idx_releases_${column}`)
			.ifNotExists()
			.on("_emdash_releases")
			.column(column)
			.execute();
	}

	await db.schema
		.createTable("_emdash_release_items")
		.ifNotExists()
		.addColumn("release_id", "text", (col) =>
			col.notNull().references("_emdash_releases.id").onDelete("cascade"),
		)
		.addColumn("collection", "text", (col) => col.notNull())
		.addColumn("entry_id", "text", (col) => col.notNull())
		.addColumn("added_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("added_at", "text", (col) => col.notNull())
		.addColumn("previous_status", "text")
		.addColumn("previous_live_revision_id", "text")
		.addColumn("published_revision_id", "text")
		.addPrimaryKeyConstraint("pk_release_items", ["release_id", "collection", "entry_id"])
		.execute();

	await db.schema
		.createIndex("idx_release_items_entry")
		.ifNotExists()
		.on("_emdash_release_items")
		.columns(["collection", "entry_id"])
		.execute();
	await db.schema
		.createIndex("idx_release_items_added_by")
		.ifNotExists()
		.on("_emdash_release_items")
		.column("added_by")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_release_items").ifExists().execute();
	await db.schema.dropTable("_emdash_releases").ifExists().execute();
}
