import { Role, toRoleLevel, type RoleLevel } from "@emdash-cms/auth";
import type { Kysely, Transaction } from "kysely";
import { ulid } from "ulidx";

import {
	ALL_COLLECTIONS,
	COLLECTION_ACTIONS,
	type CollectionAction,
	type CustomAccess,
	ceilingLevel,
	isCollectionAction,
	isMediaAccess,
	isSettingsAccess,
	type MediaAccess,
	MEDIA_ACCESS,
	type SettingsAccess,
} from "./custom-access.js";
import { MultiSiteError } from "./errors.js";
import { NO_ACCESS } from "./role-catalogue.js";
import type { ControlPlaneDatabase } from "./types.js";

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** What a custom role allows on one collection, or on every collection when collection is "*". */
export interface CustomRoleGrant {
	collection: string;
	actions: CollectionAction[];
}

/** Who holds a custom role, and where: one site, or the whole organization when siteId is null. */
export interface CustomRoleAssignment {
	id: string;
	roleId: string;
	siteId: string | null;
	/** Exactly one of userId and teamId is set. */
	userId: string | null;
	teamId: string | null;
}

/** A role an organization defines on top of the built-in ones. */
export interface CustomRole {
	id: string;
	orgId: string;
	slug: string;
	name: string;
	description: string | null;
	grants: CustomRoleGrant[];
	media: MediaAccess;
	settings: SettingsAccess;
	assignments: CustomRoleAssignment[];
}

export interface CustomRoleInput {
	slug: string;
	name: string;
	description?: string | null;
	grants: CustomRoleGrant[];
	media: MediaAccess;
	settings: SettingsAccess;
}

function requireRoleSlug(slug: string): string {
	if (!SLUG_PATTERN.test(slug)) throw new MultiSiteError("INVALID_SLUG", `Invalid slug: ${slug}`);
	return slug;
}

function collectionOrder(a: string, b: string): number {
	if (a === b) return 0;
	if (a === ALL_COLLECTIONS) return -1;
	if (b === ALL_COLLECTIONS) return 1;
	return a.localeCompare(b);
}

/** The grants with each collection once and each action once, in the canonical action order. */
export function normalizeGrants(grants: readonly CustomRoleGrant[]): CustomRoleGrant[] {
	const byCollection = new Map<string, Set<CollectionAction>>();
	for (const grant of grants) {
		const collection = grant.collection.trim();
		if (!collection) continue;
		const actions = byCollection.get(collection) ?? new Set<CollectionAction>();
		for (const action of grant.actions) {
			if (!isCollectionAction(action)) {
				throw new MultiSiteError("INVALID_ROLE", `Unknown action: ${String(action)}`);
			}
			actions.add(action);
		}
		byCollection.set(collection, actions);
	}
	return [...byCollection]
		.filter(([, actions]) => actions.size > 0)
		.map(([collection, actions]) => ({
			collection,
			actions: COLLECTION_ACTIONS.filter((action) => actions.has(action)),
		}))
		.toSorted((a, b) => collectionOrder(a.collection, b.collection));
}

async function slugTaken(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	slug: string,
	exceptRoleId: string | null,
): Promise<boolean> {
	let query = db
		.selectFrom("_emdash_custom_roles")
		.select("id")
		.where("org_id", "=", orgId)
		.where("slug", "=", slug);
	if (exceptRoleId) query = query.where("id", "!=", exceptRoleId);
	return (await query.executeTakeFirst()) !== undefined;
}

interface RoleRow {
	id: string;
	org_id: string;
	slug: string;
	name: string;
	description: string | null;
	media_access: string;
	settings_access: string;
}

interface GrantRow {
	role_id: string;
	collection: string;
	action: string;
}

interface AssignmentRow {
	id: string;
	role_id: string;
	site_id: string | null;
	user_id: string | null;
	team_id: string | null;
}

function toAssignment(row: AssignmentRow): CustomRoleAssignment {
	return {
		id: row.id,
		roleId: row.role_id,
		siteId: row.site_id,
		userId: row.user_id,
		teamId: row.team_id,
	};
}

function toRole(row: RoleRow, grants: GrantRow[], assignments: AssignmentRow[]): CustomRole {
	const actions: CustomRoleGrant[] = [];
	for (const grant of grants) {
		if (grant.role_id === row.id && isCollectionAction(grant.action)) {
			actions.push({ collection: grant.collection, actions: [grant.action] });
		}
	}
	return {
		id: row.id,
		orgId: row.org_id,
		slug: row.slug,
		name: row.name,
		description: row.description,
		grants: normalizeGrants(actions),
		media: isMediaAccess(row.media_access) ? row.media_access : "none",
		settings: isSettingsAccess(row.settings_access) ? row.settings_access : "none",
		assignments: assignments
			.filter((assignment) => assignment.role_id === row.id)
			.map(toAssignment),
	};
}

const ROLE_COLUMNS = [
	"id",
	"org_id",
	"slug",
	"name",
	"description",
	"media_access",
	"settings_access",
] as const;

const ASSIGNMENT_COLUMNS = ["id", "role_id", "site_id", "user_id", "team_id"] as const;

/** An organization's custom roles with their grants and assignments, ordered by name. */
export async function listOrgRoles(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<CustomRole[]> {
	const [roles, grants, assignments] = await Promise.all([
		db
			.selectFrom("_emdash_custom_roles")
			.select(ROLE_COLUMNS)
			.where("org_id", "=", orgId)
			.orderBy("name")
			.orderBy("id")
			.execute(),
		db
			.selectFrom("_emdash_custom_role_grants as g")
			.innerJoin("_emdash_custom_roles as r", "r.id", "g.role_id")
			.select(["g.role_id", "g.collection", "g.action"])
			.where("r.org_id", "=", orgId)
			.execute(),
		db
			.selectFrom("_emdash_custom_role_assignments")
			.select(ASSIGNMENT_COLUMNS)
			.where("org_id", "=", orgId)
			.orderBy("created_at")
			.orderBy("id")
			.execute(),
	]);
	return roles.map((row) => toRole(row, grants, assignments));
}

/** One custom role, or null when it doesn't exist. */
export async function getRole(
	db: Kysely<ControlPlaneDatabase>,
	roleId: string,
): Promise<CustomRole | null> {
	const row = await db
		.selectFrom("_emdash_custom_roles")
		.select(ROLE_COLUMNS)
		.where("id", "=", roleId)
		.executeTakeFirst();
	if (!row) return null;
	const [grants, assignments] = await Promise.all([
		db
			.selectFrom("_emdash_custom_role_grants")
			.select(["role_id", "collection", "action"])
			.where("role_id", "=", roleId)
			.execute(),
		db
			.selectFrom("_emdash_custom_role_assignments")
			.select(ASSIGNMENT_COLUMNS)
			.where("role_id", "=", roleId)
			.orderBy("created_at")
			.orderBy("id")
			.execute(),
	]);
	return toRole(row, grants, assignments);
}

function grantRows(roleId: string, grants: readonly CustomRoleGrant[]): GrantRow[] {
	return grants.flatMap((grant) =>
		grant.actions.map((action) => ({ role_id: roleId, collection: grant.collection, action })),
	);
}

function requireAccess(input: { media: string; settings: string }): void {
	if (!isMediaAccess(input.media)) {
		throw new MultiSiteError("INVALID_ROLE", `Unknown media access: ${input.media}`);
	}
	if (!isSettingsAccess(input.settings)) {
		throw new MultiSiteError("INVALID_ROLE", `Unknown settings access: ${input.settings}`);
	}
}

export async function createRole(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	input: CustomRoleInput,
): Promise<CustomRole> {
	const slug = requireRoleSlug(input.slug);
	requireAccess(input);
	const grants = normalizeGrants(input.grants);
	if (await slugTaken(db, orgId, slug, null)) {
		throw new MultiSiteError("SLUG_TAKEN", "The organization already has a role with this slug");
	}
	const id = ulid();
	const description = input.description || null;
	await db.transaction().execute(async (trx) => {
		await trx
			.insertInto("_emdash_custom_roles")
			.values({
				id,
				org_id: orgId,
				slug,
				name: input.name,
				description,
				media_access: input.media,
				settings_access: input.settings,
			})
			.execute();
		const rows = grantRows(id, grants);
		if (rows.length > 0) await trx.insertInto("_emdash_custom_role_grants").values(rows).execute();
	});
	return {
		id,
		orgId,
		slug,
		name: input.name,
		description,
		grants,
		media: input.media,
		settings: input.settings,
		assignments: [],
	};
}

/** Replaces a custom role's name, slug, description and permissions. Its assignments stay. */
export async function updateRole(
	db: Kysely<ControlPlaneDatabase>,
	roleId: string,
	input: CustomRoleInput,
): Promise<void> {
	const existing = await db
		.selectFrom("_emdash_custom_roles")
		.select("org_id")
		.where("id", "=", roleId)
		.executeTakeFirst();
	if (!existing) throw new MultiSiteError("NOT_FOUND", `Role not found: ${roleId}`);
	const slug = requireRoleSlug(input.slug);
	requireAccess(input);
	const grants = normalizeGrants(input.grants);
	if (await slugTaken(db, existing.org_id, slug, roleId)) {
		throw new MultiSiteError("SLUG_TAKEN", "The organization already has a role with this slug");
	}
	await db.transaction().execute(async (trx) => {
		await trx
			.updateTable("_emdash_custom_roles")
			.set({
				slug,
				name: input.name,
				description: input.description || null,
				media_access: input.media,
				settings_access: input.settings,
				updated_at: new Date().toISOString(),
			})
			.where("id", "=", roleId)
			.execute();
		await trx.deleteFrom("_emdash_custom_role_grants").where("role_id", "=", roleId).execute();
		const rows = grantRows(roleId, grants);
		if (rows.length > 0) await trx.insertInto("_emdash_custom_role_grants").values(rows).execute();
	});
}

/** Deletes a custom role. The people who held it fall back to their built-in role. */
export async function deleteRole(db: Kysely<ControlPlaneDatabase>, roleId: string): Promise<void> {
	await db.transaction().execute(async (trx) => {
		await trx.deleteFrom("_emdash_custom_role_assignments").where("role_id", "=", roleId).execute();
		await trx.deleteFrom("_emdash_custom_role_grants").where("role_id", "=", roleId).execute();
		await trx.deleteFrom("_emdash_custom_roles").where("id", "=", roleId).execute();
	});
}

export interface RoleAssignmentTarget {
	/** One of the organization's sites, or null for the whole organization. */
	siteId: string | null;
	userId?: string;
	teamId?: string;
}

/**
 * Gives a custom role to a member or a team of its organization, on one of
 * its sites or the whole organization. Returns the existing assignment when
 * the role is already given there.
 */
export async function assignRole(
	db: Kysely<ControlPlaneDatabase>,
	roleId: string,
	target: RoleAssignmentTarget,
): Promise<{ assignment: CustomRoleAssignment; created: boolean }> {
	if (Boolean(target.userId) === Boolean(target.teamId)) {
		throw new MultiSiteError("INVALID_ROLE", "Give the role to one person or one team");
	}
	const role = await db
		.selectFrom("_emdash_custom_roles")
		.select(["id", "org_id"])
		.where("id", "=", roleId)
		.executeTakeFirst();
	if (!role) throw new MultiSiteError("NOT_FOUND", `Role not found: ${roleId}`);
	if (target.siteId) {
		const site = await db
			.selectFrom("_emdash_sites")
			.select("id")
			.where("id", "=", target.siteId)
			.where("org_id", "=", role.org_id)
			.executeTakeFirst();
		if (!site) throw new MultiSiteError("NOT_FOUND", "The organization has no such site");
	}
	if (target.userId) {
		const member = await db
			.selectFrom("_emdash_org_members")
			.select("user_id")
			.where("org_id", "=", role.org_id)
			.where("user_id", "=", target.userId)
			.executeTakeFirst();
		if (!member) {
			throw new MultiSiteError(
				"NOT_A_MEMBER",
				"Only members of the organization can hold its roles",
			);
		}
	}
	if (target.teamId) {
		const team = await db
			.selectFrom("_emdash_teams")
			.select("id")
			.where("id", "=", target.teamId)
			.where("org_id", "=", role.org_id)
			.executeTakeFirst();
		if (!team) throw new MultiSiteError("UNKNOWN_TEAM", "The organization has no such team");
	}
	let query = db
		.selectFrom("_emdash_custom_role_assignments")
		.select(ASSIGNMENT_COLUMNS)
		.where("role_id", "=", roleId);
	query = target.siteId
		? query.where("site_id", "=", target.siteId)
		: query.where("site_id", "is", null);
	query = target.userId
		? query.where("user_id", "=", target.userId)
		: query.where("team_id", "=", target.teamId ?? "");
	const found = await query.executeTakeFirst();
	if (found) return { assignment: toAssignment(found), created: false };
	const row: AssignmentRow = {
		id: ulid(),
		role_id: roleId,
		site_id: target.siteId ?? null,
		user_id: target.userId ?? null,
		team_id: target.teamId ?? null,
	};
	await db
		.insertInto("_emdash_custom_role_assignments")
		.values({ ...row, org_id: role.org_id })
		.execute();
	return { assignment: toAssignment(row), created: true };
}

/** Takes a custom role back. Returns the assignment, or null when it didn't exist. */
export async function unassignRole(
	db: Kysely<ControlPlaneDatabase>,
	roleId: string,
	assignmentId: string,
): Promise<CustomRoleAssignment | null> {
	const row = await db
		.selectFrom("_emdash_custom_role_assignments")
		.select(ASSIGNMENT_COLUMNS)
		.where("id", "=", assignmentId)
		.where("role_id", "=", roleId)
		.executeTakeFirst();
	if (!row) return null;
	await db.deleteFrom("_emdash_custom_role_assignments").where("id", "=", assignmentId).execute();
	return toAssignment(row);
}

/** Takes back every custom role given to a person in an organization, when they leave it. */
export async function removeOrgRoleAssignments(
	db: Kysely<ControlPlaneDatabase> | Transaction<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
): Promise<void> {
	await db
		.deleteFrom("_emdash_custom_role_assignments")
		.where("org_id", "=", orgId)
		.where("user_id", "=", userId)
		.execute();
}

interface AccessRow {
	site_id: string | null;
	id: string;
	name: string;
	media_access: string;
	settings_access: string;
	collection: string | null;
	action: string | null;
}

function mergeAccess(rows: AccessRow[]): CustomAccess | null {
	if (rows.length === 0) return null;
	const roles = new Map<string, string>();
	const collections = new Map<string, Set<CollectionAction>>();
	let media: MediaAccess = "none";
	let settings: SettingsAccess = "none";
	for (const row of rows) {
		roles.set(row.id, row.name);
		if (
			isMediaAccess(row.media_access) &&
			MEDIA_ACCESS.indexOf(row.media_access) > MEDIA_ACCESS.indexOf(media)
		) {
			media = row.media_access;
		}
		if (row.settings_access === "view") settings = "view";
		if (row.collection && row.action && isCollectionAction(row.action)) {
			const actions = collections.get(row.collection) ?? new Set<CollectionAction>();
			actions.add(row.action);
			collections.set(row.collection, actions);
		}
	}
	return {
		roles: Array.from(roles, ([id, name]) => ({ id, name })).toSorted((a, b) =>
			a.name.localeCompare(b.name),
		),
		collections: Object.fromEntries(
			Array.from(collections, ([collection, actions]) => [
				collection,
				COLLECTION_ACTIONS.filter((action) => actions.has(action)),
			]),
		),
		media,
		settings,
	};
}

/**
 * The custom roles a person holds on a site, through roles given to them or
 * to their teams, merged per level: those given on the site, and those given
 * on the whole organization. Several roles at the same level add up.
 */
export async function resolveCustomAccess(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	siteId: string,
	userId: string,
): Promise<{ site: CustomAccess | null; org: CustomAccess | null }> {
	const rows = await db
		.selectFrom("_emdash_custom_role_assignments as a")
		.innerJoin("_emdash_custom_roles as r", "r.id", "a.role_id")
		.leftJoin("_emdash_custom_role_grants as g", "g.role_id", "r.id")
		.select([
			"a.site_id",
			"r.id",
			"r.name",
			"r.media_access",
			"r.settings_access",
			"g.collection",
			"g.action",
		])
		.where("a.org_id", "=", orgId)
		.where((eb) => eb.or([eb("a.site_id", "is", null), eb("a.site_id", "=", siteId)]))
		.where((eb) =>
			eb.or([
				eb("a.user_id", "=", userId),
				eb(
					"a.team_id",
					"in",
					eb
						.selectFrom("_emdash_team_members as tm")
						.innerJoin("_emdash_teams as t", "t.id", "tm.team_id")
						.select("tm.team_id")
						.where("tm.user_id", "=", userId)
						.where("t.org_id", "=", orgId),
				),
			]),
		)
		.execute();
	return {
		site: mergeAccess(rows.filter((row) => row.site_id === siteId)),
		org: mergeAccess(rows.filter((row) => row.site_id === null)),
	};
}

/** What a person can do on one site: a built-in role, narrowed by custom when a custom role applies. */
export interface SiteAccess {
	role: RoleLevel;
	custom: CustomAccess | null;
}

/**
 * What a person can do on a site. Organization Admins keep their built-in
 * role. For everyone else a custom role given on the site comes first, then
 * the site's built-in override, then a custom role given on the whole
 * organization, then the organization role. A person who isn't a member of
 * the site's organization has no access, and disabled or unknown sites grant
 * nothing.
 */
export async function resolveSiteAccess(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
	userId: string,
): Promise<SiteAccess | null> {
	const row = await db
		.selectFrom("_emdash_sites as s")
		.innerJoin("_emdash_org_members as m", (join) =>
			join.onRef("m.org_id", "=", "s.org_id").on("m.user_id", "=", userId),
		)
		.leftJoin("_emdash_site_role_overrides as o", (join) =>
			join.onRef("o.site_id", "=", "s.id").on("o.user_id", "=", userId),
		)
		.select(["s.org_id", "m.role as org_role", "o.role as override_role"])
		.where("s.id", "=", siteId)
		.where("s.status", "=", "active")
		.executeTakeFirst();
	if (!row) return null;
	if (row.override_role === NO_ACCESS) {
		if (toRoleLevel(row.org_role) < Role.ADMIN) return null;
		return { role: Role.ADMIN, custom: null };
	}
	const builtIn = toRoleLevel(row.override_role ?? row.org_role);
	if (toRoleLevel(row.org_role) >= Role.ADMIN) return { role: builtIn, custom: null };
	const custom = await resolveCustomAccess(db, row.org_id, siteId, userId);
	const applied = custom.site ?? (row.override_role === null ? custom.org : null);
	if (!applied) return { role: builtIn, custom: null };
	return { role: ceilingLevel(applied), custom: applied };
}
