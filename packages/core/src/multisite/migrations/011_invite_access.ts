import type { Kysely } from "kysely";

import { columnExists, currentTimestamp } from "../../database/dialect-helpers.js";

/**
 * Access an invitation gives besides its company role: a different role on
 * some sites, and extra access (grants). Both are applied when the
 * invitation becomes a membership. Also the answers kept for an
 * `Idempotency-Key`, so a retried invitation call gets the first answer.
 *
 * `site_limited` marks an invitation, and the membership it becomes, as
 * limited to the sites it names: a Site admin's invitation. Sites the
 * company adds later give such a member no access.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	for (const table of ["_emdash_org_invites", "_emdash_org_members"]) {
		// oxlint-disable-next-line no-await-in-loop -- two tables, one after the other
		if (!(await columnExists(db, table, "site_limited"))) {
			// oxlint-disable-next-line no-await-in-loop -- as above
			await db.schema
				.alterTable(table)
				.addColumn("site_limited", "integer", (col) => col.notNull().defaultTo(0))
				.execute();
		}
	}

	await db.schema
		.createTable("_emdash_org_invite_sites")
		.ifNotExists()
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("email", "text", (col) => col.notNull())
		.addColumn("site_id", "text", (col) =>
			col.notNull().references("_emdash_sites.id").onDelete("cascade"),
		)
		.addColumn("role", "integer", (col) => col.notNull())
		.addPrimaryKeyConstraint("pk_emdash_org_invite_sites", ["org_id", "email", "site_id"])
		.execute();

	await db.schema
		.createTable("_emdash_org_invite_grants")
		.ifNotExists()
		.addColumn("org_id", "text", (col) =>
			col.notNull().references("_emdash_orgs.id").onDelete("cascade"),
		)
		.addColumn("email", "text", (col) => col.notNull())
		.addColumn("object", "text", (col) => col.notNull())
		.addColumn("relation", "text", (col) => col.notNull())
		.addPrimaryKeyConstraint("pk_emdash_org_invite_grants", [
			"org_id",
			"email",
			"object",
			"relation",
		])
		.execute();

	await db.schema
		.createTable("_emdash_invitation_requests")
		.ifNotExists()
		.addColumn("caller", "text", (col) => col.notNull())
		.addColumn("idempotency_key", "text", (col) => col.notNull())
		.addColumn("request_hash", "text", (col) => col.notNull())
		.addColumn("status", "integer", (col) => col.notNull())
		.addColumn("body", "text", (col) => col.notNull())
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.addPrimaryKeyConstraint("pk_emdash_invitation_requests", ["caller", "idempotency_key"])
		.execute();
	await db.schema
		.createIndex("idx_invitation_requests_created_at")
		.ifNotExists()
		.on("_emdash_invitation_requests")
		.column("created_at")
		.execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_org_members").dropColumn("site_limited").execute();
	await db.schema.alterTable("_emdash_org_invites").dropColumn("site_limited").execute();
	await db.schema.dropTable("_emdash_invitation_requests").ifExists().execute();
	await db.schema.dropTable("_emdash_org_invite_grants").ifExists().execute();
	await db.schema.dropTable("_emdash_org_invite_sites").ifExists().execute();
}
