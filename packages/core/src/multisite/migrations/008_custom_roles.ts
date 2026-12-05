import type { Kysely } from "kysely";

import { currentTimestamp } from "../../database/dialect-helpers.js";

export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_custom_roles")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("slug", "text", (col) => col.notNull())
		.addColumn("name", "text", (col) => col.notNull())
		.addColumn("description", "text")
		.addColumn("media_access", "text", (col) => col.notNull().defaultTo("none"))
		.addColumn("settings_access", "text", (col) => col.notNull().defaultTo("none"))
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addColumn("updated_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addUniqueConstraint("uq_emdash_custom_roles_org_slug", ["org_id", "slug"])
		.execute();
	await db.schema
		.createIndex("idx_custom_roles_org_id")
		.ifNotExists()
		.on("_emdash_custom_roles")
		.column("org_id")
		.execute();

	await db.schema
		.createTable("_emdash_custom_role_grants")
		.ifNotExists()
		.addColumn("role_id", "text", (col) =>
			col.notNull().references("_emdash_custom_roles.id").onDelete("cascade"),
		)
		.addColumn("collection", "text", (col) => col.notNull())
		.addColumn("action", "text", (col) => col.notNull())
		.addPrimaryKeyConstraint("pk_emdash_custom_role_grants", ["role_id", "collection", "action"])
		.execute();

	await db.schema
		.createTable("_emdash_custom_role_assignments")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("role_id", "text", (col) =>
			col.notNull().references("_emdash_custom_roles.id").onDelete("cascade"),
		)
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("site_id", "text", (col) => col.references("_emdash_sites.id").onDelete("cascade"))
		.addColumn("user_id", "text")
		.addColumn("team_id", "text", (col) => col.references("_emdash_teams.id").onDelete("cascade"))
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.execute();
	await db.schema
		.createIndex("idx_custom_role_assignments_role_id")
		.ifNotExists()
		.on("_emdash_custom_role_assignments")
		.column("role_id")
		.execute();
	await db.schema
		.createIndex("idx_custom_role_assignments_org_user")
		.ifNotExists()
		.on("_emdash_custom_role_assignments")
		.columns(["org_id", "user_id"])
		.execute();
	await db.schema
		.createIndex("idx_custom_role_assignments_team_id")
		.ifNotExists()
		.on("_emdash_custom_role_assignments")
		.column("team_id")
		.execute();
	await db.schema
		.createIndex("idx_custom_role_assignments_site_id")
		.ifNotExists()
		.on("_emdash_custom_role_assignments")
		.column("site_id")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_custom_role_assignments").ifExists().execute();
	await db.schema.dropTable("_emdash_custom_role_grants").ifExists().execute();
	await db.schema.dropTable("_emdash_custom_roles").ifExists().execute();
}
