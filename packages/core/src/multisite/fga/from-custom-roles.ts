import type { Kysely } from "kysely";

import type { CollectionAction } from "../custom-access.js";
import { ALL_COLLECTIONS } from "../custom-access.js";
import { type CustomRole, type CustomRoleAssignment, listOrgRoles } from "../custom-roles.js";
import { MultiSiteError } from "../errors.js";
import type { ControlPlaneDatabase } from "../types.js";
import {
	type FgaSubject,
	type FgaTuple,
	formatObject,
	formatSubject,
	isObjectId,
} from "./model.js";
import { writeTuple } from "./tuples.js";

/**
 * The relations a collection grant carries over as, and the actions each
 * needs. A relation is written only when the grant has every action it
 * needs, because enforcement gives a relation all of them: editor saves and
 * creates, publisher publishes and deletes. Tuples therefore never allow more
 * than the custom role did.
 */
const RELATION_ACTIONS: ReadonlyArray<[relation: string, actions: CollectionAction[]]> = [
	["viewer", ["view"]],
	["editor", ["create", "edit"]],
	["publisher", ["publish", "delete"]],
	["approver", ["approve"]],
];

/** The relations a grant's actions carry over as, and the actions none of them covers. */
export function relationsForActions(actions: readonly CollectionAction[]): {
	relations: string[];
	left: CollectionAction[];
} {
	const held = new Set(actions);
	const relations: string[] = [];
	const covered = new Set<CollectionAction>();
	for (const [relation, needs] of RELATION_ACTIONS) {
		if (!needs.every((action) => held.has(action))) continue;
		relations.push(relation);
		for (const action of needs) covered.add(action);
	}
	// Every action lets the person open the collection, as the custom role does.
	if (held.size > 0 && !relations.includes("viewer")) relations.unshift("viewer");
	covered.add("view");
	return { relations, left: actions.filter((action) => !covered.has(action)) };
}

export interface RoleImportSkip {
	roleId: string;
	roleName: string;
	assignmentId: string;
	siteId: string | null;
	reason:
		| "actions_not_carried_over"
		| "media_or_settings"
		| "narrower_on_site"
		| "unknown_collection";
	detail?: string;
}

export interface RoleImportReport {
	/** Tuples written now. */
	written: FgaTuple[];
	/** Tuples that were already stored. */
	existing: number;
	/** What stays enforced only by the custom role. */
	skipped: RoleImportSkip[];
}

interface SiteContext {
	/** People whose role on the site is narrower than the organization's: a site role or a site custom role. */
	narrowed: Set<string>;
}

async function siteContexts(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	roles: CustomRole[],
): Promise<Map<string, SiteContext>> {
	const sites = await db
		.selectFrom("_emdash_sites")
		.select("id")
		.where("org_id", "=", orgId)
		.where("status", "=", "active")
		.orderBy("id")
		.execute();
	const contexts = new Map<string, SiteContext>(
		sites.map((site) => [site.id, { narrowed: new Set<string>() }]),
	);
	if (sites.length === 0) return contexts;
	const overrides = await db
		.selectFrom("_emdash_site_role_overrides")
		.select(["site_id", "user_id"])
		.where(
			"site_id",
			"in",
			sites.map((site) => site.id),
		)
		.execute();
	for (const row of overrides) contexts.get(row.site_id)?.narrowed.add(row.user_id);
	const members = await teamMembersOf(db, orgId);
	for (const role of roles) {
		for (const assignment of role.assignments) {
			if (!assignment.siteId) continue;
			const context = contexts.get(assignment.siteId);
			if (!context) continue;
			if (assignment.userId) context.narrowed.add(assignment.userId);
			if (assignment.teamId) {
				for (const userId of members.get(assignment.teamId) ?? []) context.narrowed.add(userId);
			}
		}
	}
	return contexts;
}

async function teamMembersOf(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<Map<string, string[]>> {
	const rows = await db
		.selectFrom("_emdash_team_members as tm")
		.innerJoin("_emdash_teams as t", "t.id", "tm.team_id")
		.select(["tm.team_id", "tm.user_id"])
		.where("t.org_id", "=", orgId)
		.execute();
	const members = new Map<string, string[]>();
	for (const row of rows) {
		members.set(row.team_id, [...(members.get(row.team_id) ?? []), row.user_id]);
	}
	return members;
}

function subjectOf(assignment: CustomRoleAssignment): FgaSubject | null {
	if (assignment.userId) return { type: "user", id: assignment.userId };
	if (assignment.teamId) return { type: "team", id: assignment.teamId, relation: "member" };
	return null;
}

/**
 * Writes the tuples equal to an organization's custom-role assignments, so
 * the Access screen shows and explains them. Idempotent: tuples already
 * stored are counted, not written again.
 *
 * A role given on one site carries over on that site. A role given on the
 * whole organization carries over on each active site where it applies
 * today: not where the person has a site role or a custom role of their own
 * on the site, which take precedence over it. "All collections" carries over
 * as each collection the site has now (`collectionsOf`). Media and settings
 * access, and actions no relation covers on its own (creating without
 * editing, deleting without publishing), stay with the custom role and are
 * reported in `skipped`. Custom roles stay in force either way.
 */
export async function migrateCustomRolesToTuples(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	options: {
		collectionsOf: (siteId: string) => Promise<string[]>;
		createdBy: string | null;
	},
): Promise<RoleImportReport> {
	const roles = await listOrgRoles(db, orgId);
	const contexts = await siteContexts(db, orgId, roles);
	const members = await teamMembersOf(db, orgId);
	const collectionCache = new Map<string, Promise<string[]>>();
	const collectionsOf = (siteId: string) => {
		let cached = collectionCache.get(siteId);
		if (!cached) {
			cached = options.collectionsOf(siteId);
			collectionCache.set(siteId, cached);
		}
		return cached;
	};
	const report: RoleImportReport = { written: [], existing: 0, skipped: [] };

	for (const role of roles) {
		for (const assignment of role.assignments) {
			const subject = subjectOf(assignment);
			if (!subject) continue;
			const skip = (reason: RoleImportSkip["reason"], siteId: string | null, detail?: string) =>
				report.skipped.push({
					roleId: role.id,
					roleName: role.name,
					assignmentId: assignment.id,
					siteId,
					reason,
					...(detail ? { detail } : {}),
				});
			if (role.media !== "none" || role.settings !== "none") {
				skip("media_or_settings", assignment.siteId);
			}
			const people = assignment.userId
				? [assignment.userId]
				: (members.get(assignment.teamId ?? "") ?? []);
			const sites: string[] = [];
			if (assignment.siteId) {
				if (contexts.has(assignment.siteId)) sites.push(assignment.siteId);
			} else {
				for (const [siteId, context] of contexts) {
					if (people.some((userId) => context.narrowed.has(userId))) {
						skip("narrower_on_site", siteId);
					} else {
						sites.push(siteId);
					}
				}
			}
			for (const siteId of sites) {
				for (const grant of role.grants) {
					const { relations, left } = relationsForActions(grant.actions);
					if (left.length > 0) {
						skip("actions_not_carried_over", siteId, `${grant.collection}: ${left.join(", ")}`);
					}
					// oxlint-disable-next-line no-await-in-loop -- one site's collections, read once and cached
					const collections =
						grant.collection === ALL_COLLECTIONS ? await collectionsOf(siteId) : [grant.collection];
					for (const collection of collections) {
						const id = `${siteId}/${collection}`;
						if (!isObjectId("collection", id)) {
							skip("unknown_collection", siteId, collection);
							continue;
						}
						for (const relation of relations) {
							const tuple: FgaTuple = { object: { type: "collection", id }, relation, subject };
							try {
								// oxlint-disable-next-line no-await-in-loop -- each write is checked against the model on its own
								const result = await writeTuple(db, tuple, options.createdBy);
								if (result.created) report.written.push(tuple);
								else report.existing++;
							} catch (error) {
								if (!(error instanceof MultiSiteError)) throw error;
								skip(
									"unknown_collection",
									siteId,
									`${formatObject(tuple.object)} ${relation} ${formatSubject(subject)}`,
								);
							}
						}
					}
				}
			}
		}
	}
	return report;
}
