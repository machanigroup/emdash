import type { Kysely } from "kysely";

import type { ControlPlaneDatabase } from "../types.js";
import {
	collectionOfEntry,
	FGA_MODEL,
	type FgaObject,
	type FgaSubject,
	type FgaTuple,
	formatObject,
	formatSubject,
	isObjectId,
	isObjectType,
	type ObjectType,
	siteOf,
} from "./model.js";
import { objectTuples } from "./tuples.js";

/** Where the evaluator reads tuples and the facts derived relations come from. */
export interface FgaTupleReader {
	/** Stored tuples on one object. */
	objectTuples(object: FgaObject): Promise<FgaTuple[]>;
	/** The organization a site belongs to, or null when it doesn't exist. */
	siteOrganization(siteId: string): Promise<string | null>;
	/** The people in a team. */
	teamMembers(teamId: string): Promise<string[]>;
	/** Ids of objects of a type named in an organization's tuples, as object or as subject. */
	objectsOfType(orgId: string, type: ObjectType): Promise<string[]>;
}

/** The control plane as a tuple reader. */
export function controlPlaneTupleReader(db: Kysely<ControlPlaneDatabase>): FgaTupleReader {
	return {
		objectTuples: (object) => objectTuples(db, object),
		siteOrganization: async (siteId) => {
			const row = await db
				.selectFrom("_emdash_sites")
				.select("org_id")
				.where("id", "=", siteId)
				.executeTakeFirst();
			return row?.org_id ?? null;
		},
		teamMembers: async (teamId) => {
			const rows = await db
				.selectFrom("_emdash_team_members")
				.select("user_id")
				.where("team_id", "=", teamId)
				.execute();
			return rows.map((row) => row.user_id);
		},
		objectsOfType: async (orgId, type) => {
			const [objects, subjects] = await Promise.all([
				db
					.selectFrom("_emdash_fga_tuples")
					.select("object_id as id")
					.distinct()
					.where("org_id", "=", orgId)
					.where("object_type", "=", type)
					.execute(),
				db
					.selectFrom("_emdash_fga_tuples")
					.select("subject_id as id")
					.distinct()
					.where("org_id", "=", orgId)
					.where("subject_type", "=", type)
					.execute(),
			]);
			return [...new Set([...objects, ...subjects].map((row) => row.id))];
		},
	};
}

/** Why a check was allowed: each step from the object and relation asked about down to the person. */
export interface CheckResult {
	allowed: boolean;
	path: string[];
}

interface Outcome {
	path: string[] | null;
	/** Whether a cycle or the depth limit cut the search, so a "no" isn't final. */
	cut: boolean;
}

const DENIED: Outcome = { path: null, cut: false };
const CUT: Outcome = { path: null, cut: true };

export const MAX_CHECK_DEPTH = 24;

function subjectKey(subject: FgaSubject): string {
	return subject.relation ? `${subject.type}#${subject.relation}` : subject.type;
}

/**
 * Evaluates the access model for one request: Check, its explanation, and
 * ListObjects. Tuple reads and answers are cached for the evaluator's
 * lifetime, so create one per request; a grant or revoke is seen by the next
 * request. Anything the model or the tuples don't allow is denied, including
 * malformed objects, unknown relations, cycles and chains deeper than
 * MAX_CHECK_DEPTH.
 */
export class FgaEvaluator {
	private readonly tupleCache = new Map<string, Promise<FgaTuple[]>>();
	private readonly answers = new Map<string, string[] | null>();
	private readonly teams = new Map<string, Promise<string[]>>();
	private readonly sites = new Map<string, Promise<string | null>>();

	constructor(
		private readonly reader: FgaTupleReader,
		private readonly maxDepth = MAX_CHECK_DEPTH,
	) {}

	/** Whether `userId` has `relation` on `object`. */
	async check(userId: string, relation: string, object: FgaObject): Promise<boolean> {
		return (await this.explain(userId, relation, object)).allowed;
	}

	/** Check, with the path through the tuples that allows it. */
	async explain(userId: string, relation: string, object: FgaObject): Promise<CheckResult> {
		if (!userId || !isObjectType(object.type) || !isObjectId(object.type, object.id)) {
			return { allowed: false, path: [] };
		}
		const outcome = await this.resolve(userId, relation, object, 0, new Set());
		return outcome.path ? { allowed: true, path: outcome.path } : { allowed: false, path: [] };
	}

	/**
	 * The objects of `type` on which `userId` has `relation`, among those named
	 * in the organization's tuples and `candidates`, such as every collection
	 * of a site. Objects reached only through inheritance, such as entries of a
	 * collection the person edits, are returned only when they are candidates.
	 */
	async listObjects(
		userId: string,
		relation: string,
		type: ObjectType,
		scope: { orgId: string; candidates?: readonly string[] },
	): Promise<FgaObject[]> {
		const named = await this.reader.objectsOfType(scope.orgId, type);
		const ids = [...new Set([...named, ...(scope.candidates ?? [])])]
			.filter((id) => isObjectId(type, id))
			.toSorted();
		const allowed = await Promise.all(ids.map((id) => this.check(userId, relation, { type, id })));
		return ids.filter((_, index) => allowed[index]).map((id) => ({ type, id }));
	}

	private tuplesOf(object: FgaObject): Promise<FgaTuple[]> {
		const key = formatObject(object);
		let cached = this.tupleCache.get(key);
		if (!cached) {
			cached = this.loadTuples(object);
			this.tupleCache.set(key, cached);
		}
		return cached;
	}

	/** Stored tuples on the object, plus the relations derived from where it is. */
	private async loadTuples(object: FgaObject): Promise<FgaTuple[]> {
		const stored = await this.reader.objectTuples(object);
		const derived: FgaTuple[] = [];
		const site = siteOf(object);
		switch (object.type) {
			case "site": {
				const orgId = await this.siteOrganization(object.id);
				if (orgId) {
					derived.push({
						object,
						relation: "organization",
						subject: { type: "organization", id: orgId },
					});
				}
				break;
			}
			case "collection":
			case "media_folder":
				if (site) derived.push({ object, relation: "site", subject: { type: "site", id: site } });
				break;
			case "entry":
				derived.push({ object, relation: "parent", subject: collectionOfEntry(object) });
				break;
			case "team":
				for (const userId of await this.teamMembers(object.id)) {
					derived.push({ object, relation: "member", subject: { type: "user", id: userId } });
				}
				break;
			default:
				break;
		}
		return [...this.trusted(object, stored), ...derived];
	}

	/**
	 * Drops stored tuples that would be refused on write, in case one reached
	 * the table another way: derived relations, which come only from the
	 * control plane, and parents in another site.
	 */
	private trusted(object: FgaObject, stored: FgaTuple[]): FgaTuple[] {
		return stored.filter((tuple) => {
			if (object.type === "team") return false;
			if (object.type === "site" && tuple.relation === "organization") return false;
			if (
				(object.type === "collection" || object.type === "media_folder") &&
				tuple.relation === "site"
			)
				return false;
			if (tuple.relation === "parent") {
				if (object.type === "entry" && tuple.subject.type === "collection") return false;
				if (siteOf(tuple.subject) !== siteOf(object)) return false;
			}
			return true;
		});
	}

	private siteOrganization(siteId: string): Promise<string | null> {
		let cached = this.sites.get(siteId);
		if (!cached) {
			cached = this.reader.siteOrganization(siteId);
			this.sites.set(siteId, cached);
		}
		return cached;
	}

	private teamMembers(teamId: string): Promise<string[]> {
		let cached = this.teams.get(teamId);
		if (!cached) {
			cached = this.reader.teamMembers(teamId);
			this.teams.set(teamId, cached);
		}
		return cached;
	}

	private async resolve(
		userId: string,
		relation: string,
		object: FgaObject,
		depth: number,
		visiting: ReadonlySet<string>,
	): Promise<Outcome> {
		const node = `${formatObject(object)}#${relation}`;
		const key = `${userId}|${node}`;
		const known = this.answers.get(key);
		if (known !== undefined) return { path: known, cut: false };
		if (visiting.has(node) || depth > this.maxDepth) return CUT;
		const rewrites = FGA_MODEL[object.type][relation];
		if (!rewrites) return DENIED;

		const next = new Set(visiting).add(node);
		let cut = false;
		const tuples = await this.tuplesOf(object);
		for (const rewrite of rewrites) {
			let found: Outcome = DENIED;
			if (rewrite.kind === "direct") {
				found = await this.direct(userId, relation, tuples, rewrite.types, depth, next);
			} else if (rewrite.kind === "computed") {
				found = await this.resolve(userId, rewrite.relation, object, depth + 1, next);
			} else {
				found = await this.fromParents(userId, rewrite, tuples, depth, next);
			}
			if (found.path) {
				const path = [node, ...found.path];
				this.answers.set(key, path);
				return { path, cut: false };
			}
			cut ||= found.cut;
		}
		if (!cut) this.answers.set(key, null);
		return { path: null, cut };
	}

	private async direct(
		userId: string,
		relation: string,
		tuples: FgaTuple[],
		types: readonly string[],
		depth: number,
		visiting: ReadonlySet<string>,
	): Promise<Outcome> {
		let cut = false;
		for (const tuple of tuples) {
			if (tuple.relation !== relation || !types.includes(subjectKey(tuple.subject))) continue;
			const { subject } = tuple;
			if (!subject.relation) {
				if (subject.type === "user" && subject.id === userId) {
					return { path: [formatSubject(subject)], cut: false };
				}
				continue;
			}
			const found = await this.resolve(
				userId,
				subject.relation,
				{ type: subject.type, id: subject.id },
				depth + 1,
				visiting,
			);
			if (found.path) return found;
			cut ||= found.cut;
		}
		return { path: null, cut };
	}

	private async fromParents(
		userId: string,
		rewrite: { tupleset: string; relation: string },
		tuples: FgaTuple[],
		depth: number,
		visiting: ReadonlySet<string>,
	): Promise<Outcome> {
		let cut = false;
		for (const tuple of tuples) {
			if (tuple.relation !== rewrite.tupleset || tuple.subject.relation) continue;
			const parent: FgaObject = { type: tuple.subject.type, id: tuple.subject.id };
			if (!FGA_MODEL[parent.type][rewrite.relation]) continue;
			const found = await this.resolve(userId, rewrite.relation, parent, depth + 1, visiting);
			if (found.path) return found;
			cut ||= found.cut;
		}
		return { path: null, cut };
	}
}

/** An evaluator over the control plane, for one request. */
export function createFgaEvaluator(db: Kysely<ControlPlaneDatabase>): FgaEvaluator {
	return new FgaEvaluator(controlPlaneTupleReader(db));
}
