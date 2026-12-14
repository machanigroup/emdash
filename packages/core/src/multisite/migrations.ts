import { type Kysely, sql } from "kysely";
import { type Migration, type MigrationProvider, Migrator } from "kysely/migration";

import { preparePostgresSchemaMap, relocateMappedTables } from "../database/pg-schema-map.js";
import { getPostgresSchemaMap } from "../database/schema-map.js";
import * as m001 from "./migrations/001_organizations.js";
import * as m002 from "./migrations/002_site_handoffs.js";
import * as m003 from "./migrations/003_site_locales.js";
import * as m004 from "./migrations/004_invite_expiry.js";
import * as m005 from "./migrations/005_plugin_store.js";
import * as m006 from "./migrations/006_teams.js";
import * as m007 from "./migrations/007_group_library.js";
import * as m008 from "./migrations/008_custom_roles.js";
import * as m009 from "./migrations/009_plugin_store_listing_details.js";
import * as m010 from "./migrations/010_fga_tuples.js";
import * as m011 from "./migrations/011_invite_access.js";
import type { ControlPlaneDatabase } from "./types.js";

/**
 * Control-plane migrations are tracked in their own tables so a control plane
 * can share a physical database with a site without the two migration sets
 * interfering.
 */
const CONTROL_PLANE_MIGRATION_TABLE = "_emdash_control_migrations";
const CONTROL_PLANE_MIGRATION_LOCK_TABLE = "_emdash_control_migrations_lock";

const MIGRATIONS: Record<string, Migration> = {
	"001_organizations": m001,
	"002_site_handoffs": m002,
	"003_site_locales": m003,
	"004_invite_expiry": m004,
	"005_plugin_store": m005,
	"006_teams": m006,
	"007_group_library": m007,
	"008_custom_roles": m008,
	"009_plugin_store_listing_details": m009,
	"010_fga_tuples": m010,
	"011_invite_access": m011,
};

class ControlPlaneMigrationProvider implements MigrationProvider {
	async getMigrations(): Promise<Record<string, Migration>> {
		return MIGRATIONS;
	}
}

/**
 * Whether every control-plane migration is recorded as applied. Checked before
 * running the migrator, which takes a database-wide lock even when nothing is
 * pending; on a pooled Postgres connection such as Hyperdrive, that lock can
 * outlive the request that took it.
 */
async function allApplied(db: Kysely<ControlPlaneDatabase>): Promise<boolean> {
	try {
		const { rows } = await sql<{ name: string }>`
			select name from ${sql.table(CONTROL_PLANE_MIGRATION_TABLE)}
		`.execute(db);
		const applied = new Set(rows.map((row) => row.name));
		return Object.keys(MIGRATIONS).every((name) => applied.has(name));
	} catch {
		return false;
	}
}

export async function runControlPlaneMigrations(
	db: Kysely<ControlPlaneDatabase>,
): Promise<{ applied: string[] }> {
	await preparePostgresSchemaMap(db);
	if (await allApplied(db)) return { applied: [] };
	const migrator = new Migrator({
		db,
		provider: new ControlPlaneMigrationProvider(),
		migrationTableName: CONTROL_PLANE_MIGRATION_TABLE,
		migrationLockTableName: CONTROL_PLANE_MIGRATION_LOCK_TABLE,
		migrationTableSchema: getPostgresSchemaMap(db)?.cms,
	});
	const { error, results } = await migrator.migrateToLatest();
	const applied = (results ?? [])
		.filter((result) => result.status === "Success")
		.map((result) => result.migrationName);
	if (error) {
		throw new Error("Control-plane migration failed", { cause: error });
	}
	if (applied.length > 0) await relocateMappedTables(db);
	return { applied };
}
