import type { Kysely } from "kysely";

import { currentTimestamp } from "../../database/dialect-helpers.js";

/**
 * The Group library: media shared by every site of the deployment, stored in
 * its own bucket, with company folders, brand kits and named brand admins.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_group_media")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("org_id", "text", (col) => col.references("_emdash_orgs.id").onDelete("set null"))
		.addColumn("brand_role", "text")
		.addColumn("filename", "text", (col) => col.notNull())
		.addColumn("mime_type", "text", (col) => col.notNull())
		.addColumn("size", "integer")
		.addColumn("width", "integer")
		.addColumn("height", "integer")
		.addColumn("storage_key", "text", (col) => col.notNull().unique())
		.addColumn("alt", "text")
		.addColumn("caption", "text")
		.addColumn("photographer", "text")
		.addColumn("credit", "text")
		.addColumn("licence", "text")
		.addColumn("licence_expires_at", "text")
		.addColumn("blurhash", "text")
		.addColumn("dominant_color", "text")
		.addColumn("created_by", "text")
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addColumn("updated_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.execute();
	await db.schema
		.createIndex("idx_group_media_org_id")
		.ifNotExists()
		.on("_emdash_group_media")
		.column("org_id")
		.execute();
	await db.schema
		.createIndex("idx_group_media_created")
		.ifNotExists()
		.on("_emdash_group_media")
		.columns(["created_at", "id"])
		.execute();
	await db.schema
		.createIndex("idx_group_media_brand_role")
		.ifNotExists()
		.on("_emdash_group_media")
		.columns(["org_id", "brand_role"])
		.execute();
	await db.schema
		.createIndex("idx_group_media_licence_expires_at")
		.ifNotExists()
		.on("_emdash_group_media")
		.column("licence_expires_at")
		.execute();

	await db.schema
		.createTable("_emdash_group_media_tags")
		.ifNotExists()
		.addColumn("media_id", "text", (col) =>
			col.notNull().references("_emdash_group_media.id").onDelete("cascade"),
		)
		.addColumn("tag", "text", (col) => col.notNull())
		.addPrimaryKeyConstraint("pk_emdash_group_media_tags", ["media_id", "tag"])
		.execute();
	await db.schema
		.createIndex("idx_group_media_tags_tag")
		.ifNotExists()
		.on("_emdash_group_media_tags")
		.column("tag")
		.execute();

	await db.schema
		.createTable("_emdash_group_media_orgs")
		.ifNotExists()
		.addColumn("media_id", "text", (col) =>
			col.notNull().references("_emdash_group_media.id").onDelete("cascade"),
		)
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addPrimaryKeyConstraint("pk_emdash_group_media_orgs", ["media_id", "org_id"])
		.execute();
	await db.schema
		.createIndex("idx_group_media_orgs_org_id")
		.ifNotExists()
		.on("_emdash_group_media_orgs")
		.column("org_id")
		.execute();

	await db.schema
		.createTable("_emdash_brand_admins")
		.ifNotExists()
		.addColumn("user_id", "text", (col) => col.primaryKey())
		.addColumn("added_by", "text")
		.addColumn("added_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.execute();

	await db.schema
		.createTable("_emdash_brand_kit_tokens")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("kind", "text", (col) => col.notNull())
		.addColumn("name", "text", (col) => col.notNull())
		.addColumn("value", "text", (col) => col.notNull())
		.addColumn("sort_order", "integer", (col) => col.notNull().defaultTo(0))
		.execute();
	await db.schema
		.createIndex("idx_brand_kit_tokens_org_id")
		.ifNotExists()
		.on("_emdash_brand_kit_tokens")
		.column("org_id")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_brand_kit_tokens").ifExists().execute();
	await db.schema.dropTable("_emdash_brand_admins").ifExists().execute();
	await db.schema.dropTable("_emdash_group_media_orgs").ifExists().execute();
	await db.schema.dropTable("_emdash_group_media_tags").ifExists().execute();
	await db.schema.dropTable("_emdash_group_media").ifExists().execute();
}
