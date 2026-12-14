/**
 * Optional PostgreSQL schema map.
 *
 * By default every EmDash table lives in the connection's current schema
 * (normally `public`). With a schema map, tables are grouped into several
 * schemas. This module owns the table-to-group assignment; nothing else in
 * the codebase lists tables by schema.
 *
 * Unqualified queries keep working through the role's `search_path`, which
 * must name every mapped schema. Introspection looks a table up in the schema
 * the map assigns to it instead of `current_schema()`.
 */

import type { Kysely } from "kysely";

/** Schema groups, in the order they appear on the expected `search_path`. */
export const SCHEMA_GROUPS = [
	"cms",
	"content",
	"auth",
	"plugins",
	"audit",
	"orgs",
	"access",
	"sites",
	"store",
	"media",
] as const;

export type SchemaGroup = (typeof SCHEMA_GROUPS)[number];

/**
 * The `schemas` option of the PostgreSQL adapters. `true` names each group's
 * schema after the group. In an object, an omitted group also uses its own
 * name.
 */
export type PostgresSchemaMapOption = true | Partial<Record<SchemaGroup, string>>;

/** A resolved map: the schema name for every group. */
export type PostgresSchemaMap = Readonly<Record<SchemaGroup, string>>;

const GROUP_TABLES: Readonly<Record<Exclude<SchemaGroup, "cms">, readonly string[]>> = {
	content: [
		"revisions",
		"taxonomies",
		"content_taxonomies",
		"media",
		"media_folders",
		"_emdash_bylines",
		"_emdash_content_bylines",
		"_emdash_byline_fields",
		"_emdash_byline_field_values",
		"_emdash_byline_field_group_values",
		"_emdash_relations",
		"_emdash_content_references",
		"_emdash_sections",
	],
	auth: [
		"users",
		"credentials",
		"oauth_accounts",
		"auth_tokens",
		"auth_challenges",
		"_emdash_user_sessions",
		"allowed_domains",
		"_emdash_api_tokens",
		"_emdash_oauth_clients",
		"_emdash_oauth_tokens",
		"_emdash_authorization_codes",
		"_emdash_device_codes",
		"_emdash_rate_limits",
	],
	plugins: ["_plugin_indexes", "_plugin_state", "_plugin_storage"],
	audit: ["audit_logs"],
	orgs: [
		"_emdash_orgs",
		"_emdash_org_members",
		"_emdash_org_invites",
		"_emdash_org_invite_teams",
		"_emdash_org_invite_sites",
		"_emdash_org_invite_grants",
		"_emdash_invitation_requests",
		"_emdash_teams",
		"_emdash_team_members",
	],
	access: [
		"_emdash_fga_tuples",
		"_emdash_custom_roles",
		"_emdash_custom_role_grants",
		"_emdash_custom_role_assignments",
		"_emdash_site_role_overrides",
		"_emdash_brand_admins",
	],
	sites: ["_emdash_sites", "_emdash_site_hosts", "_emdash_site_handoffs"],
	store: [
		"_emdash_plugin_store_listings",
		"_emdash_plugin_store_repos",
		"_emdash_plugin_store_settings",
	],
	media: [
		"_emdash_group_media",
		"_emdash_group_media_orgs",
		"_emdash_group_media_tags",
		"_emdash_brand_kit_tokens",
	],
};

const TABLE_GROUPS: ReadonlyMap<string, SchemaGroup> = new Map(
	Object.entries(GROUP_TABLES).flatMap(([group, tables]) =>
		// eslint-disable-next-line typescript/no-unsafe-type-assertion -- keys of GROUP_TABLES are schema groups
		tables.map((table) => [table, group as SchemaGroup] as const),
	),
);

const SCHEMA_NAME_PATTERN = /^[a-z_][a-z0-9_]*$/;
const MAX_SCHEMA_NAME_LENGTH = 63;

/**
 * The group a table belongs to. Tables not listed explicitly follow their
 * prefix: `ec_*` is content, `_plugin_*` is plugins, everything else is cms.
 */
export function tableSchemaGroup(table: string): SchemaGroup {
	const listed = TABLE_GROUPS.get(table);
	if (listed) return listed;
	if (table.startsWith("ec_")) return "content";
	if (table.startsWith("_plugin_")) return "plugins";
	return "cms";
}

/** The schema the map assigns to a table. */
export function resolveTableSchema(table: string, map: PostgresSchemaMap): string {
	return map[tableSchemaGroup(table)];
}

/** Every table the map lists by name, with its group. Prefix rules are not included. */
export function listedSchemaTables(): ReadonlyMap<string, SchemaGroup> {
	return TABLE_GROUPS;
}

/**
 * Resolve the `schemas` option. Returns null when the option is absent or
 * false, which keeps every table in the connection's current schema.
 */
export function resolvePostgresSchemaMap(option: unknown): PostgresSchemaMap | null {
	if (option === undefined || option === null || option === false) return null;
	if (option !== true && (typeof option !== "object" || Array.isArray(option))) {
		throw new Error(
			"The PostgreSQL `schemas` option must be true or an object mapping schema groups to schema names.",
		);
	}
	const overrides: Record<string, unknown> = option === true ? {} : { ...option };
	for (const key of Object.keys(overrides)) {
		if (!(SCHEMA_GROUPS as readonly string[]).includes(key)) {
			throw new Error(
				`Unknown PostgreSQL schema group "${key}". Expected one of: ${SCHEMA_GROUPS.join(", ")}.`,
			);
		}
	}
	const resolved: Partial<Record<SchemaGroup, string>> = {};
	for (const group of SCHEMA_GROUPS) {
		const value = overrides[group] ?? group;
		if (
			typeof value !== "string" ||
			!SCHEMA_NAME_PATTERN.test(value) ||
			value.length > MAX_SCHEMA_NAME_LENGTH
		) {
			throw new Error(
				`PostgreSQL schema name for "${group}" must match ${SCHEMA_NAME_PATTERN} and be at most ${MAX_SCHEMA_NAME_LENGTH} characters.`,
			);
		}
		resolved[group] = value;
	}
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- every group was assigned above
	return Object.freeze(resolved as Record<SchemaGroup, string>);
}

/** The distinct schemas of a map, in `search_path` order. */
export function schemaMapSchemas(map: PostgresSchemaMap): string[] {
	return [...new Set(SCHEMA_GROUPS.map((group) => map[group]))];
}

/** The `search_path` value a role needs for a map: every mapped schema, then `public`. */
export function schemaMapSearchPath(map: PostgresSchemaMap): string {
	return [...new Set([...schemaMapSchemas(map), "public"])].join(", ");
}

/** Declared by the PostgreSQL adapter when a schema map is configured. */
export interface SchemaMappedAdapter {
	readonly emdashSchemaMap: PostgresSchemaMap | null;
}

/**
 * The schema map configured on a database's adapter, or null when the
 * database has none (every SQLite-family database, and PostgreSQL without the
 * option).
 */
// eslint-disable-next-line typescript/no-explicit-any -- accepts any Kysely instance
export function getPostgresSchemaMap(db: Kysely<any>): PostgresSchemaMap | null {
	const adapter: object = db.getExecutor().adapter;
	if (!("emdashSchemaMap" in adapter)) return null;
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- checked by the `in` test above
	return (adapter as SchemaMappedAdapter).emdashSchemaMap ?? null;
}

/**
 * The schemas a table may be found in: its mapped schema and, until the
 * post-migration relocation moves it, the `cms` schema where unqualified DDL
 * creates new tables.
 */
export function tableSchemaCandidates(table: string, map: PostgresSchemaMap): string[] {
	const mapped = resolveTableSchema(table, map);
	return mapped === map.cms ? [mapped] : [mapped, map.cms];
}
