import { sql, type Kysely, type SelectQueryBuilder } from "kysely";

import { editorialMinRole } from "../api/authorize.js";
import type { Database } from "../database/types.js";
import { chunks, SQL_BATCH_SIZE } from "../utils/chunks.js";

const MENTION_RE = /<@([^<>\s]{1,64})>/g;
const LIKE_ESCAPE_RE = /[%_\\]/g;
// oxlint-disable-next-line no-control-regex -- matches any character outside ASCII
const NON_ASCII_RE = /[^\x00-\x7f]/;
const MENTIONABLE_SCAN_BATCH = 200;

export const EDITORIAL_MENTION_LIMIT = 50;
export const EDITORIAL_MENTIONABLE_LIMIT = 10;

export interface EditorialUser {
	id: string;
	name: string | null;
	avatarUrl: string | null;
	email: string;
	emailVerified: boolean;
	/** May take part in editorial threads and isn't disabled. */
	canComment: boolean;
}

/** The distinct user IDs a body mentions with `<@USER_ID>`, in order of first mention. */
export function extractMentions(body: string): string[] {
	const ids = new Set<string>();
	for (const match of body.matchAll(MENTION_RE)) ids.add(match[1]);
	return [...ids];
}

/** Replaces each mention token with `@` and the user's name. */
export function renderMentions(body: string, names: Map<string, string>): string {
	return body.replace(MENTION_RE, (_, id: string) => `@${names.get(id) ?? "unknown user"}`);
}

export async function findEditorialUsers(
	db: Kysely<Database>,
	ids: Iterable<string>,
): Promise<Map<string, EditorialUser>> {
	const users = new Map<string, EditorialUser>();
	for (const batch of chunks([...new Set(ids)], SQL_BATCH_SIZE)) {
		const rows = await db
			.selectFrom("users")
			.select(["id", "name", "avatar_url", "email", "email_verified", "role", "disabled"])
			.where("id", "in", batch)
			.execute();
		for (const row of rows) {
			users.set(row.id, {
				id: row.id,
				name: row.name,
				avatarUrl: row.avatar_url,
				email: row.email,
				emailVerified: row.email_verified === 1,
				canComment: !row.disabled && row.role >= editorialMinRole(),
			});
		}
	}
	return users;
}

export interface MentionablePerson {
	id: string;
	name: string | null;
	avatarUrl: string | null;
}

interface PersonRow {
	id: string;
	name: string | null;
	avatar_url: string | null;
}

function toPerson(row: PersonRow): MentionablePerson {
	return { id: row.id, name: row.name, avatarUrl: row.avatar_url };
}

/** One page of a people search: a name pattern, or only people with a name. */
export interface NameSearch {
	pattern?: string;
	namedOnly?: boolean;
	limit: number;
	offset: number;
}

/**
 * Orders a people query by display name, with unnamed people last on every
 * dialect, and applies one page of a `NameSearch` to it. `nameColumn` and
 * `idColumn` are column references such as `"name"` or `"u.name"`.
 */
export function applyNameSearch<DB, TB extends keyof DB, O>(
	query: SelectQueryBuilder<DB, TB, O>,
	nameColumn: string,
	idColumn: string,
	search: NameSearch,
): SelectQueryBuilder<DB, TB, O> {
	const name = sql.ref(nameColumn);
	// Unnamed users, including blank names, can't match a typed name, and sort last on every dialect.
	const displayName = sql`nullif(trim(${name}), '')`;
	let select = query
		.orderBy(sql`${displayName} IS NULL`)
		.orderBy(displayName)
		.orderBy(sql.ref(idColumn), "asc");
	if (search.pattern !== undefined) {
		select = select.where(sql<boolean>`lower(${name}) LIKE lower(${search.pattern}) ESCAPE '\\'`);
	}
	if (search.namedOnly) select = select.where(sql<boolean>`${displayName} IS NOT NULL`);
	return select.limit(search.limit).offset(search.offset);
}

/**
 * Up to `EDITORIAL_MENTIONABLE_LIMIT` people whose display name contains
 * `query`, read through `page`, which runs one `NameSearch` page.
 */
export async function findPeopleByName(
	page: (search: NameSearch) => Promise<PersonRow[]>,
	query: string,
): Promise<MentionablePerson[]> {
	const term = query.trim();
	if (!NON_ASCII_RE.test(term)) {
		const pattern = term ? `%${term.replace(LIKE_ESCAPE_RE, (ch) => `\\${ch}`)}%` : undefined;
		const rows = await page({ pattern, limit: EDITORIAL_MENTIONABLE_LIMIT, offset: 0 });
		return rows.map(toPerson);
	}

	// SQLite's lower() and LIKE fold only ASCII letters, so other names are matched here.
	const needle = term.toLowerCase();
	const found: MentionablePerson[] = [];
	for (
		let offset = 0;
		found.length < EDITORIAL_MENTIONABLE_LIMIT;
		offset += MENTIONABLE_SCAN_BATCH
	) {
		// oxlint-disable-next-line no-await-in-loop -- each batch is read only if the earlier ones didn't fill the list
		const rows = await page({ namedOnly: true, limit: MENTIONABLE_SCAN_BATCH, offset });
		for (const row of rows) {
			if (found.length < EDITORIAL_MENTIONABLE_LIMIT && row.name?.toLowerCase().includes(needle)) {
				found.push(toPerson(row));
			}
		}
		if (rows.length < MENTIONABLE_SCAN_BATCH) break;
	}
	return found;
}

/** Users who may be mentioned, matched by display name. Never includes email addresses. */
export function searchMentionableUsers(
	db: Kysely<Database>,
	query: string,
): Promise<MentionablePerson[]> {
	return findPeopleByName(
		(search) =>
			applyNameSearch(
				db
					.selectFrom("users")
					.select(["id", "name", "avatar_url"])
					.where("disabled", "=", 0)
					.where("role", ">=", editorialMinRole()),
				"name",
				"id",
				search,
			).execute(),
		query,
	);
}
