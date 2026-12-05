import { type Kysely, sql, type Transaction } from "kysely";

import { MultiSiteError } from "../errors.js";
import type { ControlPlaneDatabase } from "../types.js";
import {
	type FgaObject,
	type FgaSubject,
	type FgaTuple,
	isObjectId,
	isObjectType,
	siteOf,
	tupleProblem,
} from "./model.js";

type Db = Kysely<ControlPlaneDatabase> | Transaction<ControlPlaneDatabase>;

/** A stored tuple, with where it belongs and who wrote it. */
export interface StoredTuple extends FgaTuple {
	orgId: string;
	siteId: string | null;
	createdBy: string | null;
	createdAt: string;
}

interface TupleRow {
	object_type: string;
	object_id: string;
	relation: string;
	subject_type: string;
	subject_id: string;
	subject_relation: string;
	org_id: string;
	site_id: string | null;
	created_by: string | null;
	created_at: string;
}

const COLUMNS = [
	"object_type",
	"object_id",
	"relation",
	"subject_type",
	"subject_id",
	"subject_relation",
	"org_id",
	"site_id",
	"created_by",
	"created_at",
] as const;

/** Rows whose types the model no longer knows are skipped rather than trusted. */
function toTuple(row: TupleRow): StoredTuple | null {
	if (!isObjectType(row.object_type) || !isObjectType(row.subject_type)) return null;
	if (!isObjectId(row.object_type, row.object_id) || !isObjectId(row.subject_type, row.subject_id))
		return null;
	return {
		object: { type: row.object_type, id: row.object_id },
		relation: row.relation,
		subject: {
			type: row.subject_type,
			id: row.subject_id,
			...(row.subject_relation ? { relation: row.subject_relation } : {}),
		},
		orgId: row.org_id,
		siteId: row.site_id,
		createdBy: row.created_by,
		createdAt: row.created_at,
	};
}

/**
 * The organization and site an object belongs to, or null when it doesn't
 * exist: an organization itself, a team's organization, or the organization
 * of the site whose id starts the object's id.
 */
export async function objectScope(
	db: Db,
	object: FgaObject,
): Promise<{ orgId: string; siteId: string | null } | null> {
	if (object.type === "organization") {
		const org = await db
			.selectFrom("_emdash_orgs")
			.select("id")
			.where("id", "=", object.id)
			.executeTakeFirst();
		return org ? { orgId: org.id, siteId: null } : null;
	}
	if (object.type === "team") {
		const team = await db
			.selectFrom("_emdash_teams")
			.select("org_id")
			.where("id", "=", object.id)
			.executeTakeFirst();
		return team ? { orgId: team.org_id, siteId: null } : null;
	}
	const siteId = siteOf(object);
	if (!siteId) return null;
	const site = await db
		.selectFrom("_emdash_sites")
		.select("org_id")
		.where("id", "=", siteId)
		.executeTakeFirst();
	return site ? { orgId: site.org_id, siteId } : null;
}

function keyFilter(tuple: FgaTuple) {
	return {
		object_type: tuple.object.type,
		object_id: tuple.object.id,
		relation: tuple.relation,
		subject_type: tuple.subject.type,
		subject_id: tuple.subject.id,
		subject_relation: tuple.subject.relation ?? "",
	};
}

async function findTuple(db: Db, tuple: FgaTuple): Promise<TupleRow | undefined> {
	const key = keyFilter(tuple);
	return db
		.selectFrom("_emdash_fga_tuples")
		.select(COLUMNS)
		.where("object_type", "=", key.object_type)
		.where("object_id", "=", key.object_id)
		.where("relation", "=", key.relation)
		.where("subject_type", "=", key.subject_type)
		.where("subject_id", "=", key.subject_id)
		.where("subject_relation", "=", key.subject_relation)
		.executeTakeFirst();
}

/**
 * Stores a tuple the model allows. Returns the stored tuple and whether it
 * was new; writing one that exists changes nothing. Throws INVALID_TUPLE for
 * a tuple the model doesn't allow and NOT_FOUND for an object that doesn't
 * exist.
 */
export async function writeTuple(
	db: Db,
	tuple: FgaTuple,
	createdBy: string | null,
): Promise<{ tuple: StoredTuple; created: boolean }> {
	const problem = tupleProblem(tuple);
	if (problem) throw new MultiSiteError("INVALID_TUPLE", problem);
	const scope = await objectScope(db, tuple.object);
	if (!scope) throw new MultiSiteError("NOT_FOUND", "Object not found");
	const existing = await findTuple(db, tuple);
	if (existing) {
		const stored = toTuple(existing);
		if (stored) return { tuple: stored, created: false };
	}
	const createdAt = new Date().toISOString();
	await db
		.insertInto("_emdash_fga_tuples")
		.values({
			...keyFilter(tuple),
			org_id: scope.orgId,
			site_id: scope.siteId,
			created_by: createdBy,
			created_at: createdAt,
		})
		.onConflict((oc) =>
			oc
				.columns([
					"object_type",
					"object_id",
					"relation",
					"subject_type",
					"subject_id",
					"subject_relation",
				])
				.doNothing(),
		)
		.execute();
	return {
		tuple: { ...tuple, orgId: scope.orgId, siteId: scope.siteId, createdBy, createdAt },
		created: true,
	};
}

/** Deletes a tuple. Returns what was deleted, or null when it wasn't stored. */
export async function deleteTuple(db: Db, tuple: FgaTuple): Promise<StoredTuple | null> {
	const existing = await findTuple(db, tuple);
	if (!existing) return null;
	const key = keyFilter(tuple);
	await db
		.deleteFrom("_emdash_fga_tuples")
		.where("object_type", "=", key.object_type)
		.where("object_id", "=", key.object_id)
		.where("relation", "=", key.relation)
		.where("subject_type", "=", key.subject_type)
		.where("subject_id", "=", key.subject_id)
		.where("subject_relation", "=", key.subject_relation)
		.execute();
	return toTuple(existing);
}

/** Every tuple stored on one object, for the evaluator. */
export async function objectTuples(db: Db, object: FgaObject): Promise<StoredTuple[]> {
	const rows = await db
		.selectFrom("_emdash_fga_tuples")
		.select(COLUMNS)
		.where("object_type", "=", object.type)
		.where("object_id", "=", object.id)
		.execute();
	return rows.map(toTuple).filter((tuple): tuple is StoredTuple => tuple !== null);
}

export interface TupleFilter {
	orgId: string;
	siteId?: string;
	object?: FgaObject;
	/** Tuples on the object and everything inside it, such as a collection's entries. */
	within?: FgaObject;
	relation?: string;
	subject?: FgaSubject;
}

export interface TuplePage {
	items: StoredTuple[];
	nextCursor?: string;
}

function decodeOffset(cursor: string | undefined): number {
	if (!cursor) return 0;
	const value = Number.parseInt(cursor, 36);
	return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * An organization's tuples, newest first, filtered and paged. Limit defaults
 * to 50 and is clamped to 100.
 */
export async function readTuples(
	db: Db,
	filter: TupleFilter,
	page: { limit?: number; cursor?: string } = {},
): Promise<TuplePage> {
	const limit = Math.min(Math.max(page.limit ?? 50, 1), 100);
	const offset = decodeOffset(page.cursor);
	let query = db
		.selectFrom("_emdash_fga_tuples")
		.select(COLUMNS)
		.where("org_id", "=", filter.orgId);
	if (filter.siteId) query = query.where("site_id", "=", filter.siteId);
	if (filter.object) {
		query = query
			.where("object_type", "=", filter.object.type)
			.where("object_id", "=", filter.object.id);
	}
	if (filter.within) {
		const { type, id } = filter.within;
		query = query.where((eb) =>
			eb.or([
				eb.and([eb("object_type", "=", type), eb("object_id", "=", id)]),
				sql<boolean>`substr(${sql.ref("object_id")}, 1, ${id.length + 1}) = ${`${id}/`}`,
			]),
		);
	}
	if (filter.relation) query = query.where("relation", "=", filter.relation);
	if (filter.subject) {
		query = query
			.where("subject_type", "=", filter.subject.type)
			.where("subject_id", "=", filter.subject.id)
			.where("subject_relation", "=", filter.subject.relation ?? "");
	}
	const rows = await query
		.orderBy("created_at", "desc")
		.orderBy("object_type")
		.orderBy("object_id")
		.orderBy("relation")
		.orderBy("subject_type")
		.orderBy("subject_id")
		.orderBy("subject_relation")
		.limit(limit + 1)
		.offset(offset)
		.execute();
	const items = rows
		.slice(0, limit)
		.map(toTuple)
		.filter((tuple): tuple is StoredTuple => tuple !== null);
	return {
		items,
		...(rows.length > limit ? { nextCursor: (offset + limit).toString(36) } : {}),
	};
}

/** Deletes every tuple naming a person in an organization, when they leave it. */
export async function removeOrgTuplesForUser(db: Db, orgId: string, userId: string): Promise<void> {
	await db
		.deleteFrom("_emdash_fga_tuples")
		.where("org_id", "=", orgId)
		.where("subject_type", "=", "user")
		.where("subject_id", "=", userId)
		.execute();
}
