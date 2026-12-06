import type { Kysely } from "kysely";

import type { CollectionAction } from "../custom-access.js";
import { ALL_COLLECTIONS } from "../custom-access.js";
import { type CustomRole, type CustomRoleAssignment, listOrgRoles } from "../custom-roles.js";
import type { ControlPlaneDatabase } from "../types.js";
import { type FgaSubject, formatSubject, isObjectId } from "./model.js";

/**
 * The relations a collection grant maps to, and the actions each gives.
 * Enforcement gives a relation all of its actions (`creator` creates,
 * `editor` saves and creates, `publisher` publishes and deletes, `deleter`
 * deletes), so a relation is listed only when the role has every one of them:
 * the mapping never allows more than the role does.
 */
const RELATION_ACTIONS: ReadonlyArray<[relation: string, actions: CollectionAction[]]> = [
	["viewer", ["view"]],
	["creator", ["create"]],
	["editor", ["create", "edit"]],
	["publisher", ["publish", "delete"]],
	["deleter", ["delete"]],
	["approver", ["approve"]],
];

/** Relations another listed relation already includes. */
const INCLUDED_IN: ReadonlyArray<[relation: string, includedIn: string]> = [
	["creator", "editor"],
	["deleter", "publisher"],
];

/** The relations a grant's actions map to exactly, and the actions none of them covers. */
export function relationsForActions(actions: readonly CollectionAction[]): {
	relations: string[];
	left: CollectionAction[];
} {
	const held = new Set(actions);
	let relations: string[] = [];
	const covered = new Set<CollectionAction>();
	for (const [relation, needs] of RELATION_ACTIONS) {
		if (!needs.every((action) => held.has(action))) continue;
		relations.push(relation);
		for (const action of needs) covered.add(action);
	}
	for (const [relation, includedIn] of INCLUDED_IN) {
		if (relations.includes(includedIn)) relations = relations.filter((name) => name !== relation);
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

/** What one custom-role assignment would map to on one collection of one site. */
export interface RoleMapping {
	roleId: string;
	roleName: string;
	assignmentId: string;
	/** `user:{id}` or `team:{id}#member`. */
	subject: string;
	siteId: string;
	/** `collection:{siteId}/{slug}`. */
	object: string;
	relations: string[];
}

export interface RoleMappingReport {
	/** What each assignment would map to. Nothing is written. */
	mappings: RoleMapping[];
	/** What no relation maps to exactly, and stays enforced only by the custom role. */
	gaps: RoleImportSkip[];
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
 * Lists what an organization's custom-role assignments would map to as
 * resource access relations, and the gaps no relation covers exactly.
 * Writes nothing: grants copied from a role would outlive changes to the role
 * or its assignments, so custom roles stay the only source of that access.
 * The report is for planning an exact mapping later.
 *
 * A role given on one site maps on that site. A role given on the whole
 * organization maps on each active site where it applies today: not where
 * the person has a site role or a custom role of their own on the site,
 * which take precedence over it. "All collections" maps to each collection
 * the site has now (`collectionsOf`). Media and settings access, and actions
 * no relation covers exactly (editing without creating, publishing without
 * deleting), are reported as gaps.
 */
export async function mapCustomRolesToAccess(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	options: { collectionsOf: (siteId: string) => Promise<string[]> },
): Promise<RoleMappingReport> {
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
	const report: RoleMappingReport = { mappings: [], gaps: [] };

	for (const role of roles) {
		for (const assignment of role.assignments) {
			const subject = subjectOf(assignment);
			if (!subject) continue;
			const gap = (reason: RoleImportSkip["reason"], siteId: string | null, detail?: string) =>
				report.gaps.push({
					roleId: role.id,
					roleName: role.name,
					assignmentId: assignment.id,
					siteId,
					reason,
					...(detail ? { detail } : {}),
				});
			if (role.media !== "none" || role.settings !== "none") {
				gap("media_or_settings", assignment.siteId);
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
						gap("narrower_on_site", siteId);
					} else {
						sites.push(siteId);
					}
				}
			}
			for (const siteId of sites) {
				for (const grant of role.grants) {
					const { relations, left } = relationsForActions(grant.actions);
					if (left.length > 0) {
						gap("actions_not_carried_over", siteId, `${grant.collection}: ${left.join(", ")}`);
					}
					// oxlint-disable-next-line no-await-in-loop -- one site's collections, read once and cached
					const collections =
						grant.collection === ALL_COLLECTIONS ? await collectionsOf(siteId) : [grant.collection];
					for (const collection of collections) {
						const id = `${siteId}/${collection}`;
						if (!isObjectId("collection", id)) {
							gap("unknown_collection", siteId, collection);
							continue;
						}
						if (relations.length === 0) continue;
						report.mappings.push({
							roleId: role.id,
							roleName: role.name,
							assignmentId: assignment.id,
							subject: formatSubject(subject),
							siteId,
							object: `collection:${id}`,
							relations,
						});
					}
				}
			}
		}
	}
	return report;
}
