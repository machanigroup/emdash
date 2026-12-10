import { hasPermission, type Permission } from "@emdash-cms/auth";
import { type Kysely, sql } from "kysely";

import { referenceFieldConstraints } from "../../api/handlers/validate-references.js";
import { ContentRepository } from "../../database/repositories/content.js";
import { RelationRepository } from "../../database/repositories/relation.js";
import { RevisionRepository } from "../../database/repositories/revision.js";
import type { Database } from "../../database/types.js";
import { readStagedReferences } from "../../references/staged.js";
import { type GrantedAccess, REQUEST_RELATIONS } from "./enforce.js";

const PERMISSIONS: Record<"edit" | "publish", readonly [own: Permission, any: Permission]> = {
	edit: ["content:edit_own", "content:edit_any"],
	publish: ["content:publish_own", "content:publish_any"],
};

/** An entry a grant-raised request acts on, or reaches. */
export interface GrantEntry {
	collection: string;
	id: string;
	authorId: string | null;
}

/**
 * Whether a person whose request their tuples raised may also edit or publish
 * an entry: their role allows it (on their own entry, or on anyone's), or
 * their tuples give the matching relation on it. True when nothing was
 * raised, since the route's usual checks then decide.
 */
export async function grantCovers(
	granted: GrantedAccess | undefined,
	userId: string,
	entry: GrantEntry,
	request: "edit" | "publish",
): Promise<boolean> {
	if (!granted) return true;
	const level = granted.roleLevel(entry.collection, request);
	if (level !== null) {
		const [own, any] = PERMISSIONS[request];
		if (hasPermission({ role: level }, any)) return true;
		if (entry.authorId === userId && hasPermission({ role: level }, own)) return true;
	}
	return granted.hasOnEntry(entry.collection, entry.id, REQUEST_RELATIONS[request]);
}

const COLLECTION_SLUG = /^[a-z][a-z0-9_]{0,62}$/;

/** Every entry of a translation group, trashed ones included. */
async function entriesOfGroup(
	db: Kysely<Database>,
	collection: string,
	group: string,
): Promise<Array<{ id: string; authorId: string | null }>> {
	if (!COLLECTION_SLUG.test(collection)) return [];
	const { rows } = await sql<{ id: string; author_id: string | null }>`
		SELECT id, author_id FROM ${sql.table(`ec_${collection}`)} WHERE translation_group = ${group}
	`.execute(db);
	return rows.map((row) => ({ id: row.id, authorId: row.author_id }));
}

/**
 * For a save a person's tuples raised: the first entry, other than the one
 * saved, whose links the save's `references` would change and that the
 * person may not edit, or null when there is none.
 *
 * A field on the child end of its relation selects the entries pointing at
 * this one, so changing it adds or removes children of other entries. Each
 * entry whose link would appear or disappear, in every locale, must be one the
 * person may edit through their role or their tuples. A field on the parent
 * end only changes this entry's own selection. `entryId` is null for an
 * entry that doesn't exist yet, which holds no links.
 */
export async function referenceChangeBeyondGrant(
	db: Kysely<Database>,
	granted: GrantedAccess | undefined,
	userId: string,
	collection: string,
	entryId: string | null,
	references: Record<string, string[]> | undefined,
): Promise<GrantEntry | null> {
	if (!granted || !references) return null;
	const constraints = await referenceFieldConstraints(db, collection);
	const childFields = Object.keys(references).filter(
		(field) => constraints.get(field)?.relationSide === "child",
	);
	if (childFields.length === 0) return null;

	const content = new ContentRepository(db);
	const entry = entryId ? await content.findByIdOrSlug(collection, entryId) : null;
	// An entry that can't be found fails the save on its own.
	if (entryId && !entry) return null;
	const group = entry?.translationGroup ?? null;
	const staged = entry?.draftRevisionId
		? readStagedReferences((await new RevisionRepository(db).findById(entry.draftRevisionId))?.data)
		: undefined;
	const relations = new RelationRepository(db);

	for (const field of childFields) {
		const relationName = constraints.get(field)!.relation;
		// oxlint-disable-next-line no-await-in-loop -- a save names few reference fields
		const relation =
			(await relations.findById(relationName)) ?? (await relations.findBySlug(relationName));
		if (!relation) continue;
		const parentCollection = relation.parentCollection;
		const current = new Set(
			staged?.[field] ??
				(group
					? (await relations.getParents(relation.id, group)).map((link) => link.parentGroup)
					: []),
		);
		const selected = await content.findManyByIdOrSlug(parentCollection, references[field] ?? []);
		const next = new Set<string>();
		for (const item of selected.values()) {
			if (item.translationGroup) next.add(item.translationGroup);
		}
		const changed = [
			...[...next].filter((g) => !current.has(g)),
			...[...current].filter((g) => !next.has(g)),
		];
		for (const changedGroup of changed) {
			for (const parent of await entriesOfGroup(db, parentCollection, changedGroup)) {
				const target = { collection: parentCollection, ...parent };
				if (!(await grantCovers(granted, userId, target, "edit"))) return target;
			}
		}
	}
	return null;
}
