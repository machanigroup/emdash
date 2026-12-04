import type { Kysely } from "kysely";

/**
 * Each person's in-app notifications on this site. Timestamps carry no column
 * default: handlers write ISO 8601 strings.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_notifications")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("user_id", "text", (col) => col.notNull().references("users.id").onDelete("cascade"))
		.addColumn("kind", "text", (col) => col.notNull())
		.addColumn("actor_id", "text", (col) => col.references("users.id").onDelete("set null"))
		.addColumn("collection", "text")
		.addColumn("entry_id", "text")
		.addColumn("thread_id", "text")
		.addColumn("comment_id", "text")
		.addColumn("subject", "text", (col) => col.notNull())
		.addColumn("excerpt", "text")
		.addColumn("data", "text")
		.addColumn("created_at", "text", (col) => col.notNull())
		.addColumn("read_at", "text")
		.execute();

	await db.schema
		.createIndex("idx_notifications_user")
		.ifNotExists()
		.on("_emdash_notifications")
		.columns(["user_id", "created_at"])
		.execute();
	await db.schema
		.createIndex("idx_notifications_user_unread")
		.ifNotExists()
		.on("_emdash_notifications")
		.columns(["user_id", "read_at"])
		.execute();
	await db.schema
		.createIndex("idx_notifications_actor_id")
		.ifNotExists()
		.on("_emdash_notifications")
		.column("actor_id")
		.execute();
	await db.schema
		.createIndex("idx_notifications_thread")
		.ifNotExists()
		.on("_emdash_notifications")
		.columns(["thread_id", "comment_id"])
		.execute();
	await db.schema
		.createIndex("idx_notifications_entry")
		.ifNotExists()
		.on("_emdash_notifications")
		.columns(["collection", "entry_id"])
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_notifications").ifExists().execute();
}
