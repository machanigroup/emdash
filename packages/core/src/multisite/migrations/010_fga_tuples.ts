import type { Kysely } from "kysely";

import { currentTimestamp } from "../../database/dialect-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_fga_tuples")
		.ifNotExists()
		.addColumn("object_type", "text", (col) => col.notNull())
		.addColumn("object_id", "text", (col) => col.notNull())
		.addColumn("relation", "text", (col) => col.notNull())
		.addColumn("subject_type", "text", (col) => col.notNull())
		.addColumn("subject_id", "text", (col) => col.notNull())
		.addColumn("subject_relation", "text", (col) => col.notNull().defaultTo(""))
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("site_id", "text", (col) => col.references("_emdash_sites.id").onDelete("cascade"))
		.addColumn("created_by", "text")
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addPrimaryKeyConstraint("pk_emdash_fga_tuples", [
			"object_type",
			"object_id",
			"relation",
			"subject_type",
			"subject_id",
			"subject_relation",
		])
		.execute();
	await db.schema
		.createIndex("idx_fga_tuples_subject")
		.ifNotExists()
		.on("_emdash_fga_tuples")
		.columns(["subject_type", "subject_id", "relation", "object_type"])
		.execute();
	await db.schema
		.createIndex("idx_fga_tuples_org_id")
		.ifNotExists()
		.on("_emdash_fga_tuples")
		.column("org_id")
		.execute();
	await db.schema
		.createIndex("idx_fga_tuples_site_id")
		.ifNotExists()
		.on("_emdash_fga_tuples")
		.column("site_id")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_fga_tuples").ifExists().execute();
}
