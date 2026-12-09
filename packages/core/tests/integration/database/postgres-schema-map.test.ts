/**
 * Optional PostgreSQL schema map: fresh-install migrations, relocation,
 * introspection helpers, content tables, and the startup search_path check.
 *
 * Runs only when EMDASH_TEST_PG is set. Every mapped schema carries a unique
 * per-test prefix, so tests stay isolated inside the worker database.
 */

import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import {
	columnExists,
	indexExists,
	listTableColumns,
	listTablesLike,
	tableExists,
} from "../../../src/database/dialect-helpers.js";
import { enforceRuntimeMigrationPolicy } from "../../../src/database/migrations/policy.js";
import { runMigrations } from "../../../src/database/migrations/runner.js";
import {
	PostgresSchemaMapError,
	relocateMappedTables,
} from "../../../src/database/pg-schema-map.js";
import { resolveTableSchema } from "../../../src/database/schema-map.js";
import {
	installMediaUsageCaptureTriggers,
	verifyMediaUsageCaptureTriggers,
} from "../../../src/media/usage/capture-triggers.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import {
	createTestPostgresSchemaMapDatabase,
	hasPgTestDatabase,
	type PgSchemaMapTestContext,
	setupTestPostgresDatabase,
	teardownTestPostgresDatabase,
	teardownTestPostgresSchemaMapDatabase,
} from "../../utils/test-db.js";

interface TableRow {
	schema_name: string;
	table_name: string;
}

async function tablesIn(ctx: PgSchemaMapTestContext, schemas: string[]): Promise<TableRow[]> {
	const result = await sql<TableRow>`
		SELECT table_schema::text AS schema_name, table_name::text AS table_name
		FROM information_schema.tables
		WHERE table_schema = ANY(${schemas}::text[]) AND table_type = 'BASE TABLE'
		ORDER BY table_name
	`.execute(ctx.db);
	return result.rows;
}

async function publicTables(ctx: PgSchemaMapTestContext): Promise<string[]> {
	const result = await sql<{ table_name: string }>`
		SELECT table_name::text AS table_name FROM information_schema.tables
		WHERE table_schema = 'public'
	`.execute(ctx.db);
	return result.rows.map((row) => row.table_name).toSorted();
}

describe.runIf(hasPgTestDatabase)("PostgreSQL schema map", () => {
	let ctx: PgSchemaMapTestContext | undefined;

	afterEach(async () => {
		if (ctx) await teardownTestPostgresSchemaMapDatabase(ctx);
		ctx = undefined;
	});

	it("migrates an empty database into the mapped layout", async () => {
		ctx = await createTestPostgresSchemaMapDatabase();
		const schemas = [...new Set(Object.values(ctx.map))];
		const publicBefore = await publicTables(ctx);

		const { applied } = await runMigrations(ctx.db);
		expect(applied.length).toBeGreaterThan(100);

		const tables = await tablesIn(ctx, schemas);
		const misplaced = tables.filter(
			(row) => row.schema_name !== resolveTableSchema(row.table_name, ctx!.map),
		);
		expect(misplaced).toEqual([]);
		expect(await publicTables(ctx)).toEqual(publicBefore);

		const where = (name: string) => tables.find((row) => row.table_name === name)?.schema_name;
		expect(where("_emdash_migrations")).toBe(ctx.map.cms);
		expect(where("_emdash_migrations_lock")).toBe(ctx.map.cms);
		expect(where("options")).toBe(ctx.map.cms);
		expect(where("revisions")).toBe(ctx.map.content);
		expect(where("media")).toBe(ctx.map.content);
		expect(where("users")).toBe(ctx.map.auth);
		expect(where("_plugin_storage")).toBe(ctx.map.plugins);
		expect(where("audit_logs")).toBe(ctx.map.audit);

		// Same tables as an ordinary single-schema install.
		const plain = await setupTestPostgresDatabase();
		try {
			const plainTables = await sql<{ table_name: string }>`
				SELECT table_name::text AS table_name FROM information_schema.tables
				WHERE table_schema = ${plain.schemaName} AND table_type = 'BASE TABLE'
			`.execute(plain.db);
			expect(tables.map((row) => row.table_name).toSorted()).toEqual(
				plainTables.rows.map((row) => row.table_name).toSorted(),
			);
		} finally {
			await teardownTestPostgresDatabase(plain);
		}

		const functions = await sql<{ schema_name: string; name: string }>`
			SELECT namespace.nspname::text AS schema_name, procedure.proname::text AS name
			FROM pg_proc AS procedure
			INNER JOIN pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
			WHERE namespace.nspname = ANY(${schemas}::text[])
		`.execute(ctx.db);
		expect(functions.rows.length).toBeGreaterThan(0);
		expect(functions.rows.every((row) => row.schema_name === ctx!.map.cms)).toBe(true);
	});

	it("leaves an already-migrated database unchanged", async () => {
		ctx = await createTestPostgresSchemaMapDatabase();
		await runMigrations(ctx.db);
		const before = await tablesIn(ctx, [...new Set(Object.values(ctx.map))]);

		expect(await runMigrations(ctx.db)).toEqual({ applied: [] });
		expect(await relocateMappedTables(ctx.db)).toEqual([]);
		expect(await tablesIn(ctx, [...new Set(Object.values(ctx.map))])).toEqual(before);
	});

	it("moves tables left in the cms schema to their mapped schema", async () => {
		ctx = await createTestPostgresSchemaMapDatabase();
		await runMigrations(ctx.db);
		await sql`CREATE TABLE ${sql.ref(`${ctx.map.cms}.ec_stray`)} (id text PRIMARY KEY)`.execute(
			ctx.db,
		);
		await sql`CREATE TABLE ${sql.ref(`${ctx.map.cms}._plugin_extra`)} (id text)`.execute(ctx.db);
		await sql`CREATE TABLE ${sql.ref(`${ctx.map.cms}._emdash_extra`)} (id text)`.execute(ctx.db);

		expect((await relocateMappedTables(ctx.db)).toSorted()).toEqual(
			[`${ctx.map.content}.ec_stray`, `${ctx.map.plugins}._plugin_extra`].toSorted(),
		);
		expect(await relocateMappedTables(ctx.db)).toEqual([]);
		expect(await tableExists(ctx.db, "ec_stray")).toBe(true);
	});

	it("looks tables, columns and indexes up in their mapped schemas", async () => {
		ctx = await createTestPostgresSchemaMapDatabase();
		await runMigrations(ctx.db);

		expect(await tableExists(ctx.db, "users")).toBe(true);
		expect(await tableExists(ctx.db, "_plugin_state")).toBe(true);
		expect(await tableExists(ctx.db, "ec_missing")).toBe(false);
		expect(await columnExists(ctx.db, "users", "email")).toBe(true);
		expect(await columnExists(ctx.db, "_plugin_state", "registry_slug")).toBe(true);
		expect(await columnExists(ctx.db, "users", "no_such_column")).toBe(false);
		expect(await indexExists(ctx.db, "idx_plugin_state_registry")).toBe(true);
		expect(await indexExists(ctx.db, "idx_no_such_index")).toBe(false);
		expect((await listTableColumns(ctx.db, "audit_logs")).map((column) => column.name)).toContain(
			"id",
		);
		expect(await listTablesLike(ctx.db, "_plugin_%")).toEqual([
			"_plugin_indexes",
			"_plugin_state",
			"_plugin_storage",
		]);

		// A same-named table in a schema the map does not assign it to is not found.
		await sql`CREATE TABLE ${sql.ref(`${ctx.map.audit}.ec_elsewhere`)} (id text)`.execute(ctx.db);
		expect(await tableExists(ctx.db, "ec_elsewhere")).toBe(false);
		expect(await listTablesLike(ctx.db, "ec_%")).toEqual([]);
	});

	it("creates collection tables in the content schema with working media usage triggers", async () => {
		ctx = await createTestPostgresSchemaMapDatabase();
		await runMigrations(ctx.db);
		const registry = new SchemaRegistry(ctx.db);
		await registry.createCollection({ slug: "posts", label: "Posts" });
		const collection = await registry.getCollection("posts");
		if (!collection) throw new Error("Expected posts collection");

		const placement = await sql<{ schema_name: string }>`
			SELECT table_schema::text AS schema_name FROM information_schema.tables
			WHERE table_name = 'ec_posts' AND table_schema = ANY(${Object.values(ctx.map)}::text[])
		`.execute(ctx.db);
		expect(placement.rows).toEqual([{ schema_name: ctx.map.content }]);
		expect(await listTablesLike(ctx.db, "ec_%")).toEqual(["ec_posts"]);
		expect(await indexExists(ctx.db, "idx_ec_posts_slug")).toBe(true);

		await ctx.db
			.insertInto("_emdash_media_usage_index_status")
			.values({
				adapter_id: "content-media",
				scope_type: "collection",
				scope_key: "posts",
				collection_id: collection.id,
				status: "complete",
				completed_at: "2026-08-01T00:00:00.000Z",
				reconciliation_required: 0,
				capture_state: "installing",
			})
			.execute();
		const identity = { collectionId: collection.id, collectionSlug: "posts" };
		await installMediaUsageCaptureTriggers(ctx.db, identity);
		expect(await verifyMediaUsageCaptureTriggers(ctx.db, identity)).toBe(true);
		await ctx.db
			.updateTable("_emdash_media_usage_index_status")
			.set({ capture_state: "active" })
			.where("collection_id", "=", collection.id)
			.execute();

		await sql`INSERT INTO ec_posts (id, slug) VALUES ('entry-1', 'first')`.execute(ctx.db);
		const work = await ctx.db
			.selectFrom("_emdash_media_usage_work")
			.select(["content_id", "state"])
			.where("collection_id", "=", collection.id)
			.execute();
		expect(work).toEqual([{ content_id: "entry-1", state: "pending" }]);

		const fn = await sql<{ schema_name: string }>`
			SELECT namespace.nspname::text AS schema_name
			FROM pg_proc AS procedure
			INNER JOIN pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
			WHERE procedure.proname = 'emdash_media_usage_capture_work'
				AND namespace.nspname = ANY(${Object.values(ctx.map)}::text[])
		`.execute(ctx.db);
		expect(fn.rows).toEqual([{ schema_name: ctx.map.cms }]);

		await registry.createCollection({ slug: "pages", label: "Pages" });
		await registry.createField("pages", { slug: "title", label: "Title", type: "string" });
		expect(await columnExists(ctx.db, "ec_pages", "title")).toBe(true);
		expect(await listTablesLike(ctx.db, "ec_%")).toEqual(["ec_pages", "ec_posts"]);
		await registry.deleteCollection("pages", { force: true });
		expect(await tableExists(ctx.db, "ec_pages")).toBe(false);
	});

	it("puts control-plane tables in their mapped schemas", async () => {
		ctx = await createTestPostgresSchemaMapDatabase();
		await runMigrations(ctx.db);
		const { applied } = await runControlPlaneMigrations(ctx.db as never);
		expect(applied.length).toBeGreaterThan(0);

		const tables = await tablesIn(ctx, [...new Set(Object.values(ctx.map))]);
		const where = (name: string) => tables.find((row) => row.table_name === name)?.schema_name;
		expect(where("_emdash_control_migrations")).toBe(ctx.map.cms);
		expect(where("_emdash_orgs")).toBe(ctx.map.orgs);
		expect(where("_emdash_sites")).toBe(ctx.map.sites);
		expect(where("_emdash_fga_tuples")).toBe(ctx.map.access);
		expect(where("_emdash_plugin_store_listings")).toBe(ctx.map.store);
		expect(where("_emdash_group_media")).toBe(ctx.map.media);
		expect(
			tables.filter((row) => row.schema_name !== resolveTableSchema(row.table_name, ctx!.map)),
		).toEqual([]);
		expect(await runControlPlaneMigrations(ctx.db as never)).toEqual({ applied: [] });
	});

	it("checks the search_path at startup in manual migration mode", async () => {
		ctx = await createTestPostgresSchemaMapDatabase({ searchPath: "role" });
		await expect(enforceRuntimeMigrationPolicy(ctx.db, "manual")).rejects.toThrow(
			PostgresSchemaMapError,
		);
	});

	it("refuses to migrate when the search_path does not cover the map", async () => {
		ctx = await createTestPostgresSchemaMapDatabase({ searchPath: "role" });
		const error = await runMigrations(ctx.db).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(PostgresSchemaMapError);
		const message = (error as Error).message;
		expect(message).toContain(`"${ctx.map.content}"`);
		expect(message).toContain("ALTER ROLE");
		expect(message).toContain(`SET search_path = ${ctx.map.cms}, ${ctx.map.content}`);
		expect(await tableExists(ctx.db, "_emdash_migrations")).toBe(false);
	});
});
