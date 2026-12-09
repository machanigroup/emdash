/**
 * Startup checks and table placement for the optional PostgreSQL schema map.
 *
 * With a map configured, core migrations still create tables unqualified, so
 * on a fresh database they land in the first `search_path` schema, which must
 * be the `cms` schema. After each migration run, every table in that schema
 * whose mapped schema differs is moved with `ALTER TABLE ... SET SCHEMA`.
 * On a database already in the mapped layout this finds nothing to move.
 */

import { type Kysely, sql } from "kysely";

import {
	getPostgresSchemaMap,
	type PostgresSchemaMap,
	resolveTableSchema,
	schemaMapSchemas,
	schemaMapSearchPath,
} from "./schema-map.js";

/** Migration bookkeeping tables, which must stay in the cms schema. */
const MIGRATION_TABLES = ["_emdash_migrations", "_emdash_control_migrations"] as const;

const PLAIN_IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/;

export class PostgresSchemaMapError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "PostgresSchemaMapError";
	}
}

const prepared = new WeakMap<object, Promise<void>>();

/**
 * Verify the connection can see every mapped schema, then move any table that
 * an earlier run left in the cms schema. Runs once per adapter; a failure is
 * retried by the next call. Does nothing without a schema map.
 */
// eslint-disable-next-line typescript/no-explicit-any -- accepts any Kysely instance
export function preparePostgresSchemaMap(db: Kysely<any>): Promise<void> {
	const map = getPostgresSchemaMap(db);
	if (!map) return Promise.resolve();
	const adapter: object = db.getExecutor().adapter;
	let pending = prepared.get(adapter);
	if (!pending) {
		pending = (async () => {
			await assertSearchPathCoversSchemaMap(db, map);
			await relocateMappedTables(db);
		})();
		prepared.set(adapter, pending);
		pending.catch(() => prepared.delete(adapter));
	}
	return pending;
}

interface SearchPathState {
	role: string;
	searchSchemas: string[];
	existingSchemas: string[];
}

async function readSearchPathState(
	// eslint-disable-next-line typescript/no-explicit-any -- accepts any Kysely instance
	db: Kysely<any>,
	schemas: string[],
): Promise<SearchPathState> {
	const result = await sql<{
		role_name: string;
		search_schemas: string[];
		existing_schemas: string[];
	}>`
		SELECT
			current_user::text AS role_name,
			current_schemas(false)::text[] AS search_schemas,
			ARRAY(
				SELECT nspname::text FROM pg_namespace WHERE nspname = ANY(${schemas}::text[])
			) AS existing_schemas
	`.execute(db);
	const row = result.rows[0];
	return {
		role: row?.role_name ?? "",
		searchSchemas: row?.search_schemas ?? [],
		existingSchemas: row?.existing_schemas ?? [],
	};
}

/**
 * Fail unless `current_schemas(false)` lists every mapped schema with the cms
 * schema first. Unless `create` is false, mapped schemas that do not exist yet
 * are created first, since PostgreSQL leaves a missing schema out of
 * `current_schemas`.
 */
export async function assertSearchPathCoversSchemaMap(
	// eslint-disable-next-line typescript/no-explicit-any -- accepts any Kysely instance
	db: Kysely<any>,
	map: PostgresSchemaMap,
	options: { create?: boolean } = {},
): Promise<void> {
	const schemas = schemaMapSchemas(map);
	let state = await readSearchPathState(db, schemas);
	const absent = schemas.filter((schema) => !state.existingSchemas.includes(schema));
	if (absent.length > 0 && options.create !== false) {
		for (const schema of absent) {
			await sql`CREATE SCHEMA IF NOT EXISTS ${sql.ref(schema)}`.execute(db);
		}
		state = await readSearchPathState(db, schemas);
	}

	const fix = `ALTER ROLE ${quoteIdent(state.role)} SET search_path = ${schemaMapSearchPath(map)}`;
	const missing = schemas.filter((schema) => !state.searchSchemas.includes(schema));
	if (missing.length > 0) {
		throw new PostgresSchemaMapError(
			`PostgreSQL schema map: the connection's search_path is missing schema(s) ${missing
				.map((schema) => `"${schema}"`)
				.join(
					", ",
				)}. Run "${fix};" and reconnect. For a direct connection without a pooler, the searchPath: "connection" option sets it per connection instead.`,
		);
	}
	if (state.searchSchemas[0] !== map.cms) {
		throw new PostgresSchemaMapError(
			`PostgreSQL schema map: the first schema on the connection's search_path must be the cms schema "${map.cms}", not "${state.searchSchemas[0] ?? ""}". Run "${fix};" and reconnect.`,
		);
	}
}

function quoteIdent(identifier: string): string {
	return PLAIN_IDENTIFIER_PATTERN.test(identifier)
		? identifier
		: `"${identifier.replaceAll('"', '""')}"`;
}

/**
 * Move every table in the cms schema whose mapped schema differs into its
 * mapped schema. Idempotent: on a database already in the mapped layout it
 * reads the catalog once and changes nothing. Returns the moved tables as
 * `schema.table`. Does nothing without a schema map.
 */
// eslint-disable-next-line typescript/no-explicit-any -- accepts any Kysely instance
export async function relocateMappedTables(db: Kysely<any>): Promise<string[]> {
	const map = getPostgresSchemaMap(db);
	if (!map) return [];
	const schemas = schemaMapSchemas(map);

	const result = await sql<{ schema_name: string; table_name: string; visible: boolean }>`
		SELECT
			namespace.nspname::text AS schema_name,
			relation.relname::text AS table_name,
			pg_table_is_visible(relation.oid) AS visible
		FROM pg_class AS relation
		INNER JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
		WHERE relation.relkind IN ('r', 'p')
			AND (
				namespace.nspname = ANY(${schemas}::text[])
				OR relation.relname = ANY(${[...MIGRATION_TABLES]}::text[])
			)
	`.execute(db);

	for (const table of MIGRATION_TABLES) {
		const visible = result.rows.find((row) => row.table_name === table && row.visible);
		if (visible && visible.schema_name !== map.cms) {
			throw new PostgresSchemaMapError(
				`PostgreSQL schema map: ${table} is in schema "${visible.schema_name}", not the cms schema "${map.cms}". This database was migrated without the schema map. Move its tables into the mapped schemas before turning the option on, or turn it off.`,
			);
		}
	}

	const present = new Set(
		result.rows
			.filter((row) => schemas.includes(row.schema_name))
			.map((row) => `${row.schema_name}.${row.table_name}`),
	);
	const moved: string[] = [];
	for (const row of result.rows) {
		if (row.schema_name !== map.cms || !PLAIN_IDENTIFIER_PATTERN.test(row.table_name)) continue;
		const target = resolveTableSchema(row.table_name, map);
		if (target === map.cms) continue;
		if (present.has(`${target}.${row.table_name}`)) {
			throw new PostgresSchemaMapError(
				`PostgreSQL schema map: ${row.table_name} exists in both "${map.cms}" and "${target}". Remove the copy EmDash does not use.`,
			);
		}
		await sql`
			ALTER TABLE ${sql.ref(`${map.cms}.${row.table_name}`)} SET SCHEMA ${sql.ref(target)}
		`.execute(db);
		moved.push(`${target}.${row.table_name}`);
	}
	return moved;
}
