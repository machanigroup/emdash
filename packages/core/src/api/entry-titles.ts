import { sql, type Kysely } from "kysely";

import type { Database } from "../database/types.js";
import { validateIdentifier } from "../database/validate.js";
import { chunks, SQL_BATCH_SIZE } from "../utils/chunks.js";

export interface EntrySummary {
	collection: string;
	collectionLabel: string;
	id: string;
	title: string;
	locale: string | null;
	status: string | null;
	/** Set when the entry is in the trash. */
	deletedAt: string | null;
}

export interface CollectionTitleInfo {
	slug: string;
	label: string;
	labelSingular: string;
	/** The column holding each entry's title, or null when the collection has none. */
	titleColumn: string | null;
	hasSeo: boolean;
}

/** Collection slugs never contain a colon, so the key is unambiguous. */
export const entryKey = (collection: string, id: string) => `${collection}:${id}`;

/** Every collection with the column that holds its entries' titles. */
export async function collectionTitleInfo(db: Kysely<Database>): Promise<CollectionTitleInfo[]> {
	const [collections, fields] = await Promise.all([
		db
			.selectFrom("_emdash_collections")
			.select(["id", "slug", "label", "label_singular", "title_field", "has_seo"])
			.orderBy("slug")
			.execute(),
		db.selectFrom("_emdash_fields").select(["collection_id", "slug", "column_type"]).execute(),
	]);
	const textFields = new Map<string, Set<string>>();
	for (const field of fields) {
		if (field.column_type !== "TEXT") continue;
		const set = textFields.get(field.collection_id) ?? new Set<string>();
		set.add(field.slug);
		textFields.set(field.collection_id, set);
	}
	return collections.map((row) => {
		const available = textFields.get(row.id) ?? new Set<string>();
		const candidate = row.title_field && available.has(row.title_field) ? row.title_field : "title";
		return {
			slug: row.slug,
			label: row.label,
			labelSingular: row.label_singular ?? row.label,
			titleColumn: available.has(candidate) ? candidate : null,
			hasSeo: row.has_seo === 1,
		};
	});
}

interface EntryRow {
	id: string;
	slug: string | null;
	locale: string | null;
	status: string | null;
	deleted_at: string | null;
	title: string | null;
}

/**
 * Titles of the entries `refs` name, from each collection's title column,
 * falling back to the slug. Entries that no longer exist are left out.
 */
export async function describeEntries(
	db: Kysely<Database>,
	refs: Iterable<{ collection: string; id: string }>,
	collections?: CollectionTitleInfo[],
): Promise<Map<string, EntrySummary>> {
	const byCollection = new Map<string, Set<string>>();
	for (const ref of refs) {
		const ids = byCollection.get(ref.collection) ?? new Set<string>();
		ids.add(ref.id);
		byCollection.set(ref.collection, ids);
	}
	const found = new Map<string, EntrySummary>();
	if (byCollection.size === 0) return found;
	const info = new Map((collections ?? (await collectionTitleInfo(db))).map((c) => [c.slug, c]));
	await Promise.all(
		Array.from(byCollection, async ([collection, ids]) => {
			const col = info.get(collection);
			if (!col) return;
			validateIdentifier(collection, "collection");
			if (col.titleColumn) validateIdentifier(col.titleColumn, "title field");
			const table = sql.ref(`ec_${collection}`);
			const title = col.titleColumn ? sql.ref(col.titleColumn) : sql`NULL`;
			for (const batch of chunks([...ids], SQL_BATCH_SIZE)) {
				// oxlint-disable-next-line no-await-in-loop -- batches keep each query under the bound-parameter limit
				const { rows } = await sql<EntryRow>`
					SELECT id, slug, locale, status, deleted_at, ${title} AS title
					FROM ${table}
					WHERE id IN (${sql.join(batch)})
				`.execute(db);
				for (const row of rows) {
					const text = typeof row.title === "string" ? row.title.trim() : "";
					found.set(entryKey(collection, row.id), {
						collection,
						collectionLabel: col.label,
						id: row.id,
						title: text || row.slug || `${col.labelSingular} entry`,
						locale: row.locale,
						status: row.status,
						deletedAt: row.deleted_at,
					});
				}
			}
		}),
	);
	return found;
}
