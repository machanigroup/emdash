import {
	type CompiledQuery,
	type DatabaseConnection,
	type Driver,
	Kysely,
	PostgresIntrospector,
	PostgresQueryCompiler,
	type QueryResult,
} from "kysely";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
	columnExists,
	contentTableDdlName,
	indexExists,
	listTableColumns,
	listTablesLike,
	tableExists,
} from "../../../src/database/dialect-helpers.js";
import { FailFastPostgresDialect } from "../../../src/database/pg-migration-lock.js";
import {
	getPostgresSchemaMap,
	listedSchemaTables,
	resolvePostgresSchemaMap,
	resolveTableSchema,
	SCHEMA_GROUPS,
	schemaMapSchemas,
	schemaMapSearchPath,
	tableSchemaCandidates,
	tableSchemaGroup,
} from "../../../src/database/schema-map.js";
import { libsql, postgres, sqlite } from "../../../src/db/adapters.js";

const DEFAULT_MAP = resolvePostgresSchemaMap(true)!;

describe("resolvePostgresSchemaMap", () => {
	it("is off when the option is absent or false", () => {
		expect(resolvePostgresSchemaMap(undefined)).toBeNull();
		expect(resolvePostgresSchemaMap(null)).toBeNull();
		expect(resolvePostgresSchemaMap(false)).toBeNull();
	});

	it("names every schema after its group for true", () => {
		expect(DEFAULT_MAP).toEqual(Object.fromEntries(SCHEMA_GROUPS.map((group) => [group, group])));
	});

	it("keeps default names for groups an object omits", () => {
		const map = resolvePostgresSchemaMap({ content: "site_content", cms: "emdash" });
		expect(map?.content).toBe("site_content");
		expect(map?.cms).toBe("emdash");
		expect(map?.auth).toBe("auth");
	});

	it("rejects unknown groups and unsafe schema names", () => {
		expect(() => resolvePostgresSchemaMap({ nope: "x" })).toThrow(
			/Unknown PostgreSQL schema group/,
		);
		expect(() => resolvePostgresSchemaMap({ content: "Content" })).toThrow(/must match/);
		expect(() => resolvePostgresSchemaMap({ content: 'a"; drop' })).toThrow(/must match/);
		expect(() => resolvePostgresSchemaMap({ content: "x".repeat(64) })).toThrow(/at most 63/);
		expect(() => resolvePostgresSchemaMap("yes")).toThrow(/must be true or an object/);
	});
});

describe("resolveTableSchema", () => {
	it.each([
		["ec_posts", "content"],
		["revisions", "content"],
		["media_folders", "content"],
		["_emdash_bylines", "content"],
		["_emdash_sections", "content"],
		["users", "auth"],
		["_emdash_user_sessions", "auth"],
		["_emdash_rate_limits", "auth"],
		["_plugin_state", "plugins"],
		["_plugin_future", "plugins"],
		["audit_logs", "audit"],
		["_emdash_orgs", "orgs"],
		["_emdash_team_members", "orgs"],
		["_emdash_org_invite_sites", "orgs"],
		["_emdash_org_invite_grants", "orgs"],
		["_emdash_invitation_requests", "orgs"],
		["_emdash_fga_tuples", "access"],
		["_emdash_brand_admins", "access"],
		["_emdash_site_hosts", "sites"],
		["_emdash_plugin_store_repos", "store"],
		["_emdash_group_media_tags", "media"],
		["_emdash_brand_kit_tokens", "media"],
		["options", "cms"],
		["_emdash_migrations", "cms"],
		["_emdash_migrations_lock", "cms"],
		["_emdash_control_migrations", "cms"],
		["_emdash_control_migrations_lock", "cms"],
		["_emdash_media_usage_work", "cms"],
		["_emdash_future", "cms"],
		["anything_else", "cms"],
	])("assigns %s to %s", (table, group) => {
		expect(tableSchemaGroup(table)).toBe(group);
		expect(resolveTableSchema(table, DEFAULT_MAP)).toBe(group);
	});

	it("uses the configured schema names", () => {
		const map = resolvePostgresSchemaMap({ content: "site_content" })!;
		expect(resolveTableSchema("ec_posts", map)).toBe("site_content");
	});

	it("lists every group except cms explicitly", () => {
		const groups = new Set(listedSchemaTables().values());
		expect([...groups].toSorted()).toEqual(SCHEMA_GROUPS.filter((g) => g !== "cms").toSorted());
	});

	it("looks for a table in its schema and, until relocation, in cms", () => {
		expect(tableSchemaCandidates("users", DEFAULT_MAP)).toEqual(["auth", "cms"]);
		expect(tableSchemaCandidates("options", DEFAULT_MAP)).toEqual(["cms"]);
	});
});

describe("schemaMapSearchPath", () => {
	it("lists every mapped schema with cms first, then public", () => {
		expect(schemaMapSearchPath(DEFAULT_MAP)).toBe(
			"cms, content, auth, plugins, audit, orgs, access, sites, store, media, public",
		);
	});

	it("lists a shared schema once", () => {
		const map = resolvePostgresSchemaMap({ store: "cms", media: "cms" })!;
		expect(schemaMapSchemas(map)).toEqual([
			"cms",
			"content",
			"auth",
			"plugins",
			"audit",
			"orgs",
			"access",
			"sites",
		]);
	});
});

class RecordingDriver implements Driver {
	readonly queries: CompiledQuery[] = [];
	async init(): Promise<void> {}
	async acquireConnection(): Promise<DatabaseConnection> {
		const queries = this.queries;
		return {
			async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
				queries.push(query);
				return { rows: [] };
			},
			// oxlint-disable-next-line require-yield -- never streams
			async *streamQuery() {
				throw new Error("not supported");
			},
		};
	}
	async beginTransaction(): Promise<void> {}
	async commitTransaction(): Promise<void> {}
	async rollbackTransaction(): Promise<void> {}
	async releaseConnection(): Promise<void> {}
	async destroy(): Promise<void> {}
}

function recordingPostgres(schemas?: true): { db: Kysely<unknown>; driver: RecordingDriver } {
	const driver = new RecordingDriver();
	const dialect = new FailFastPostgresDialect({ pool: {} as never, schemas });
	const db = new Kysely<unknown>({
		dialect: {
			createAdapter: () => dialect.createAdapter(),
			createDriver: () => driver,
			createIntrospector: (kysely) => new PostgresIntrospector(kysely),
			createQueryCompiler: () => new PostgresQueryCompiler(),
		},
	});
	return { db, driver };
}

async function introspectionSql(db: Kysely<unknown>, driver: RecordingDriver): Promise<string[]> {
	await tableExists(db, "users");
	await indexExists(db, "idx_users_email");
	await columnExists(db, "users", "email");
	await listTablesLike(db, "ec_%");
	await listTableColumns(db, "users");
	return driver.queries.map((query) => query.sql.replace(/\s+/g, " ").trim());
}

describe("PostgreSQL introspection SQL", () => {
	it("filters on current_schema() without a schema map", async () => {
		const { db, driver } = recordingPostgres();
		expect(getPostgresSchemaMap(db)).toBeNull();
		expect(await introspectionSql(db, driver)).toEqual([
			"SELECT EXISTS( SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1 ) as exists",
			"SELECT EXISTS( SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = $1 ) as exists",
			"SELECT EXISTS( SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2 ) as exists",
			"SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name LIKE $1 ORDER BY table_name",
			"SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position",
		]);
		expect(contentTableDdlName(db, "ec_posts")).toBe("ec_posts");
	});

	it("filters on the mapped schemas with a schema map", async () => {
		const { db, driver } = recordingPostgres(true);
		expect(getPostgresSchemaMap(db)).toEqual(DEFAULT_MAP);
		const statements = await introspectionSql(db, driver);
		expect(statements.some((statement) => statement.includes("current_schema()"))).toBe(false);
		expect(driver.queries[0]?.parameters).toEqual([["auth", "cms"], "users"]);
		expect(contentTableDdlName(db, "ec_posts")).toBe("content.ec_posts");
	});
});

describe("schema map on adapter descriptors", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("passes the map to the PostgreSQL runtime and migration configs", () => {
		const descriptor = postgres({
			connectionString: "postgres://localhost/emdash",
			schemas: true,
			searchPath: "connection",
		});
		expect(descriptor.config).toMatchObject({ schemas: true, searchPath: "connection" });
		expect(descriptor.migrations?.manifestConfig).toEqual({
			connectionStringEnv: "DATABASE_URL",
			schemas: true,
			searchPath: "connection",
		});
	});

	it("leaves PostgreSQL descriptors unchanged without a map", () => {
		expect(postgres({ connectionString: "postgres://localhost/emdash" }).migrations).toEqual({
			entrypoint: "emdash/internal/db/postgres-migrations",
			manifestConfig: { connectionStringEnv: "DATABASE_URL" },
		});
	});

	it("rejects an invalid map at config time", () => {
		expect(() => postgres({ schemas: { content: "Bad-Name" } })).toThrow(/must match/);
	});

	it("warns once that SQLite-family adapters ignore the option", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const config = { url: "file:./data.db", schemas: true } as never;
		expect(sqlite(config).config).toBe(config);
		libsql(config);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0]?.[0])).toContain("only applies to PostgreSQL");
	});
});
