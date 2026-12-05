import type { Kysely } from "kysely";

/**
 * Work people assign each other on this site, optionally about one entry.
 * Timestamps carry no column default: handlers write ISO 8601 strings.
 * `due_date` is a calendar date (YYYY-MM-DD). The reminder columns record
 * when "due tomorrow" and "overdue" were sent, so each goes out once.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_tasks")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("title", "text", (col) => col.notNull())
		.addColumn("description", "text")
		.addColumn("status", "text", (col) => col.notNull())
		.addColumn("assignee_id", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("created_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("due_date", "text")
		.addColumn("collection", "text")
		.addColumn("entry_id", "text")
		.addColumn("locale", "text")
		.addColumn("created_at", "text", (col) => col.notNull())
		.addColumn("updated_at", "text", (col) => col.notNull())
		.addColumn("completed_at", "text")
		.addColumn("completed_by", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("due_reminded_at", "text")
		.addColumn("overdue_reminded_at", "text")
		.execute();

	await db.schema
		.createIndex("idx_tasks_assignee_status")
		.ifNotExists()
		.on("_emdash_tasks")
		.columns(["assignee_id", "status", "due_date"])
		.execute();
	await db.schema
		.createIndex("idx_tasks_status_due")
		.ifNotExists()
		.on("_emdash_tasks")
		.columns(["status", "due_date"])
		.execute();
	await db.schema
		.createIndex("idx_tasks_entry")
		.ifNotExists()
		.on("_emdash_tasks")
		.columns(["collection", "entry_id"])
		.execute();
	await db.schema
		.createIndex("idx_tasks_created_by")
		.ifNotExists()
		.on("_emdash_tasks")
		.column("created_by")
		.execute();
	await db.schema
		.createIndex("idx_tasks_completed_by")
		.ifNotExists()
		.on("_emdash_tasks")
		.column("completed_by")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_tasks").ifExists().execute();
}
