import type { Kysely } from "kysely";

/**
 * Migration: sign-in sessions the server can list, expire, and revoke.
 *
 * The session cookie's data names one row here. A missing, revoked, or
 * expired row ends the session on its next request.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_user_sessions")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("user_id", "text", (col) => col.notNull())
		.addColumn("method", "text", (col) => col.notNull())
		.addColumn("second_factor", "integer", (col) => col.notNull().defaultTo(0))
		.addColumn("ip", "text")
		.addColumn("user_agent", "text")
		.addColumn("created_at", "text", (col) => col.notNull())
		.addColumn("last_seen_at", "text", (col) => col.notNull())
		.addColumn("expires_at", "text", (col) => col.notNull())
		.addColumn("revoked_at", "text")
		.execute();

	await db.schema
		.createIndex("idx_user_sessions_user_id")
		.ifNotExists()
		.on("_emdash_user_sessions")
		.column("user_id")
		.execute();

	await db.schema
		.createIndex("idx_user_sessions_expires_at")
		.ifNotExists()
		.on("_emdash_user_sessions")
		.column("expires_at")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_user_sessions").ifExists().execute();
}
