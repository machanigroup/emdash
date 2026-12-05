import type { Kysely } from "kysely";

import { currentTimestamp } from "../../database/dialect-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_teams")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("slug", "text", (col) => col.notNull())
		.addColumn("name", "text", (col) => col.notNull())
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addColumn("updated_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addUniqueConstraint("uq_emdash_teams_org_slug", ["org_id", "slug"])
		.execute();
	await db.schema
		.createIndex("idx_teams_org_id")
		.ifNotExists()
		.on("_emdash_teams")
		.column("org_id")
		.execute();

	await db.schema
		.createTable("_emdash_team_members")
		.ifNotExists()
		.addColumn("team_id", "text", (col) =>
			col.notNull().references("_emdash_teams.id").onDelete("cascade"),
		)
		.addColumn("user_id", "text", (col) => col.notNull())
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addPrimaryKeyConstraint("pk_emdash_team_members", ["team_id", "user_id"])
		.execute();
	await db.schema
		.createIndex("idx_team_members_user_id")
		.ifNotExists()
		.on("_emdash_team_members")
		.column("user_id")
		.execute();

	await db.schema
		.createTable("_emdash_org_invite_teams")
		.ifNotExists()
		.addColumn("org_id", "text", (col) => col.notNull())
		.addColumn("email", "text", (col) => col.notNull())
		.addColumn("team_id", "text", (col) =>
			col.notNull().references("_emdash_teams.id").onDelete("cascade"),
		)
		.addPrimaryKeyConstraint("pk_emdash_org_invite_teams", ["org_id", "email", "team_id"])
		.execute();
	await db.schema
		.createIndex("idx_org_invite_teams_team_id")
		.ifNotExists()
		.on("_emdash_org_invite_teams")
		.column("team_id")
		.execute();
	await db.schema
		.createIndex("idx_org_invite_teams_email")
		.ifNotExists()
		.on("_emdash_org_invite_teams")
		.column("email")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_org_invite_teams").ifExists().execute();
	await db.schema.dropTable("_emdash_team_members").ifExists().execute();
	await db.schema.dropTable("_emdash_teams").ifExists().execute();
}
