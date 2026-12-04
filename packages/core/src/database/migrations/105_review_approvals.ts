import type { Kysely } from "kysely";

/**
 * Timestamps carry no column default: handlers write ISO 8601 strings, which a
 * `datetime('now')` default would not sort against.
 *
 * `revision_key` names the draft an approval was given to: the entry's draft
 * revision ID, or a fingerprint of its content when it has no draft revision.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_review_requests")
		.ifNotExists()
		.addColumn("collection", "text", (col) => col.notNull())
		.addColumn("entry_id", "text", (col) => col.notNull())
		.addColumn("state", "text", (col) => col.notNull())
		.addColumn("revision_key", "text", (col) => col.notNull())
		.addColumn("submitted_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("submitted_at", "text", (col) => col.notNull())
		.addColumn("thread_id", "text")
		.addColumn("updated_at", "text", (col) => col.notNull())
		.addPrimaryKeyConstraint("pk_review_requests", ["collection", "entry_id"])
		.execute();

	await db.schema
		.createIndex("idx_review_requests_state")
		.ifNotExists()
		.on("_emdash_review_requests")
		.columns(["state", "submitted_at"])
		.execute();
	await db.schema
		.createIndex("idx_review_requests_submitted_by")
		.ifNotExists()
		.on("_emdash_review_requests")
		.column("submitted_by")
		.execute();

	await db.schema
		.createTable("_emdash_review_approvals")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("collection", "text", (col) => col.notNull())
		.addColumn("entry_id", "text", (col) => col.notNull())
		.addColumn("revision_key", "text", (col) => col.notNull())
		.addColumn("approver_id", "text", (col) =>
			col.notNull().references("users.id").onDelete("cascade"),
		)
		.addColumn("created_at", "text", (col) => col.notNull())
		.execute();

	await db.schema
		.createIndex("idx_review_approvals_unique")
		.ifNotExists()
		.on("_emdash_review_approvals")
		.columns(["collection", "entry_id", "revision_key", "approver_id"])
		.unique()
		.execute();
	await db.schema
		.createIndex("idx_review_approvals_approver_id")
		.ifNotExists()
		.on("_emdash_review_approvals")
		.column("approver_id")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_review_approvals").ifExists().execute();
	await db.schema.dropTable("_emdash_review_requests").ifExists().execute();
}
