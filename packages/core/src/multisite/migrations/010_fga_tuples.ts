import { type Kysely, type RawBuilder, sql } from "kysely";

import { isPostgres } from "../../database/dialect-helpers.js";

/**
 * Now as an ISO 8601 string in UTC with milliseconds, the format `writeTuple`
 * writes (`Date.prototype.toISOString`), so rows sort the same whichever wrote
 * them. The code always sets the column; this only covers other writers.
 */
function isoTimestamp(db: Kysely<unknown>): RawBuilder<string> {
	if (isPostgres(db)) {
		return sql`(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`;
	}
	return sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;
}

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
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(isoTimestamp(db)))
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
	// ListObjects reads the ids of one type named in an organization's tuples,
	// as object and as subject.
	await db.schema
		.createIndex("idx_fga_tuples_org_object_type")
		.ifNotExists()
		.on("_emdash_fga_tuples")
		.columns(["org_id", "object_type"])
		.execute();
	await db.schema
		.createIndex("idx_fga_tuples_org_subject_type")
		.ifNotExists()
		.on("_emdash_fga_tuples")
		.columns(["org_id", "subject_type"])
		.execute();
	await db.schema
		.createIndex("idx_fga_tuples_site_id")
		.ifNotExists()
		.on("_emdash_fga_tuples")
		.column("site_id")
		.execute();
	// A folder or entry has one parent. The database enforces it, so two
	// concurrent writes can't both give an object a parent.
	await db.schema
		.createIndex("idx_fga_tuples_one_parent")
		.ifNotExists()
		.unique()
		.on("_emdash_fga_tuples")
		.columns(["object_type", "object_id"])
		.where(sql.ref("relation"), "=", "parent")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_fga_tuples").ifExists().execute();
}
