import { Role, toRoleLevel, type RoleLevel } from "@emdash-cms/auth";
import { sql, type ExpressionBuilder, type Kysely, type Transaction } from "kysely";
import { ulid } from "ulidx";

import { removeOrgRoleAssignments } from "./custom-roles.js";
import { MultiSiteError } from "./errors.js";
import { removeOrgTuplesForUser, type StoredTuple } from "./fga/tuples.js";
import { requireHostname } from "./hosts.js";
import {
	applyInviteAccess,
	clearInviteAccess,
	getInviteAccess,
	type AppliedInviteAccess,
} from "./invite-access.js";
import { parseSiteLocales } from "./locales.js";
import { NO_ACCESS, type SiteRoleLevel, toSiteRoleLevel } from "./role-catalogue.js";
import { removeFromOrgTeams } from "./teams.js";
import type { ControlPlaneDatabase, Organization, Site } from "./types.js";

/** How long an organization invitation can be accepted. */
export const ORG_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function requireSlug(slug: string): string {
	if (!SLUG_PATTERN.test(slug)) {
		throw new MultiSiteError("INVALID_SLUG", `Invalid slug: ${slug}`);
	}
	return slug;
}

function requireRole(role: number): RoleLevel {
	try {
		return toRoleLevel(role);
	} catch {
		throw new MultiSiteError("INVALID_ROLE", `Invalid role level: ${role}`);
	}
}

export async function createOrganization(
	db: Kysely<ControlPlaneDatabase>,
	input: { slug: string; name: string },
): Promise<Organization> {
	const org = { id: ulid(), slug: requireSlug(input.slug), name: input.name };
	await db.insertInto("_emdash_orgs").values(org).execute();
	return org;
}

/**
 * Registers a site and its hostnames in one transaction. The first hostname is
 * the site's primary hostname. Members and pending invitations limited to
 * the sites a Site admin gave them get no access to it.
 */
export async function createSite(
	db: Kysely<ControlPlaneDatabase>,
	input: {
		orgId: string;
		slug: string;
		name: string;
		databaseRef: string;
		storageRef?: string | null;
		hostnames: string[];
	},
): Promise<Site> {
	const hostnames = [...new Set(input.hostnames.map(requireHostname))];
	const site: Site = {
		id: ulid(),
		orgId: input.orgId,
		slug: requireSlug(input.slug),
		name: input.name,
		databaseRef: input.databaseRef,
		storageRef: input.storageRef ?? null,
		status: "active",
	};
	await db.transaction().execute(async (trx) => {
		await trx
			.insertInto("_emdash_sites")
			.values({
				id: site.id,
				org_id: site.orgId,
				slug: site.slug,
				name: site.name,
				database_ref: site.databaseRef,
				storage_ref: site.storageRef,
				status: site.status,
			})
			.execute();
		const limited = await trx
			.selectFrom("_emdash_org_members")
			.select("user_id")
			.where("org_id", "=", site.orgId)
			.where("site_limited", "=", 1)
			.where("role", "<", Role.ADMIN)
			.execute();
		if (limited.length > 0) {
			await trx
				.insertInto("_emdash_site_role_overrides")
				.values(limited.map((row) => ({ site_id: site.id, user_id: row.user_id, role: NO_ACCESS })))
				.execute();
		}
		const pending = await trx
			.selectFrom("_emdash_org_invites")
			.select("email")
			.where("org_id", "=", site.orgId)
			.where("site_limited", "=", 1)
			.execute();
		if (pending.length > 0) {
			await trx
				.insertInto("_emdash_org_invite_sites")
				.values(
					pending.map((row) => ({
						org_id: site.orgId,
						email: row.email,
						site_id: site.id,
						role: NO_ACCESS,
					})),
				)
				.execute();
		}
		if (hostnames.length === 0) return;
		await trx
			.insertInto("_emdash_site_hosts")
			.values(
				hostnames.map((hostname, index) => ({
					hostname,
					site_id: site.id,
					is_primary: index === 0 ? 1 : 0,
				})),
			)
			.execute();
	});
	return site;
}

/**
 * Adds a member or changes their role. `siteLimited` applies only to a new
 * member: one a Site admin added, whom sites created later don't include.
 */
export async function setOrgMember(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
	role: number,
	options: { siteLimited?: boolean } = {},
): Promise<void> {
	const level = requireRole(role);
	await db
		.insertInto("_emdash_org_members")
		.values({
			org_id: orgId,
			user_id: userId,
			role: level,
			site_limited: options.siteLimited ? 1 : 0,
		})
		.onConflict((oc) => oc.columns(["org_id", "user_id"]).doUpdateSet({ role: level }))
		.execute();
}

/**
 * Removes a member, the member's role overrides on the organization's sites,
 * their places in its teams, and their custom roles and resource grants.
 * `onGrantsRemoved` runs in the same transaction, so a failure there (such as
 * writing the audit log) keeps the member.
 */
export async function removeOrgMember(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
	onGrantsRemoved?: (
		trx: Transaction<ControlPlaneDatabase>,
		grants: StoredTuple[],
	) => Promise<void>,
): Promise<StoredTuple[]> {
	return db.transaction().execute(async (trx) => {
		await trx
			.deleteFrom("_emdash_site_role_overrides")
			.where("user_id", "=", userId)
			.where(
				"site_id",
				"in",
				trx.selectFrom("_emdash_sites").select("id").where("org_id", "=", orgId),
			)
			.execute();
		await removeFromOrgTeams(trx, orgId, userId);
		await removeOrgRoleAssignments(trx, orgId, userId);
		const grants = await removeOrgTuplesForUser(trx, orgId, userId);
		await trx
			.deleteFrom("_emdash_org_members")
			.where("org_id", "=", orgId)
			.where("user_id", "=", userId)
			.execute();
		await onGrantsRemoved?.(trx, grants);
		return grants;
	});
}

/** Gives a member of the site's organization a different role on that one site. */
export async function setSiteRoleOverride(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
	userId: string,
	role: number,
): Promise<void> {
	const level = role === NO_ACCESS ? NO_ACCESS : requireRole(role);
	const member = await db
		.selectFrom("_emdash_sites as s")
		.innerJoin("_emdash_org_members as m", (join) =>
			join.onRef("m.org_id", "=", "s.org_id").on("m.user_id", "=", userId),
		)
		.select("s.id")
		.where("s.id", "=", siteId)
		.executeTakeFirst();
	if (!member) {
		throw new MultiSiteError(
			"NOT_A_MEMBER",
			"Site role overrides need membership in the site's organization",
		);
	}
	await db
		.insertInto("_emdash_site_role_overrides")
		.values({ site_id: siteId, user_id: userId, role: level })
		.onConflict((oc) => oc.columns(["site_id", "user_id"]).doUpdateSet({ role: level }))
		.execute();
}

export async function clearSiteRoleOverride(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
	userId: string,
): Promise<void> {
	await db
		.deleteFrom("_emdash_site_role_overrides")
		.where("site_id", "=", siteId)
		.where("user_id", "=", userId)
		.execute();
}

export async function setSiteStatus(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
	status: Site["status"],
): Promise<void> {
	const result = await db
		.updateTable("_emdash_sites")
		.set({ status, updated_at: new Date().toISOString() })
		.where("id", "=", siteId)
		.executeTakeFirst();
	if (result.numUpdatedRows === 0n) {
		throw new MultiSiteError("NOT_FOUND", `Site not found: ${siteId}`);
	}
}

export interface AccessibleSite {
	id: string;
	slug: string;
	name: string;
	orgId: string;
	orgSlug: string;
	orgName: string;
	role: RoleLevel;
}

/** Active sites a user can reach, with the effective role on each, for the site switcher. */
export async function listSitesForUser(
	db: Kysely<ControlPlaneDatabase>,
	userId: string,
): Promise<AccessibleSite[]> {
	const rows = await db
		.selectFrom("_emdash_org_members as m")
		.innerJoin("_emdash_orgs as org", "org.id", "m.org_id")
		.innerJoin("_emdash_sites as s", "s.org_id", "m.org_id")
		.leftJoin("_emdash_site_role_overrides as o", (join) =>
			join.onRef("o.site_id", "=", "s.id").on("o.user_id", "=", userId),
		)
		.select([
			"s.id",
			"s.slug",
			"s.name",
			"org.id as org_id",
			"org.slug as org_slug",
			"org.name as org_name",
			"m.role as org_role",
			"o.role as override_role",
		])
		.where("m.user_id", "=", userId)
		.where("s.status", "=", "active")
		.orderBy("org.slug")
		.orderBy("s.slug")
		.execute();
	return rows
		.filter((row) => row.override_role !== NO_ACCESS || row.org_role >= Role.ADMIN)
		.map((row) => ({
			id: row.id,
			slug: row.slug,
			name: row.name,
			orgId: row.org_id,
			orgSlug: row.org_slug,
			orgName: row.org_name,
			role: toRoleLevel(
				row.override_role === NO_ACCESS ? row.org_role : (row.override_role ?? row.org_role),
			),
		}));
}

/**
 * Invites an email address to an organization. The invitation becomes a
 * membership the next time an account with that email signs in on the admin
 * host, so people can be invited before they have an account. It expires
 * after {@link ORG_INVITE_TTL_MS}; inviting the same address again renews it.
 * `teamIds`, teams of the organization, replaces the teams the person joins
 * on accepting; left out, a renewed invitation keeps its teams.
 */
export async function inviteToOrg(
	db: Kysely<ControlPlaneDatabase>,
	input: {
		orgId: string;
		email: string;
		role: number;
		invitedBy: string | null;
		teamIds?: readonly string[];
		/** A Site admin's invitation, limited to the sites it names. Left out, a renewal keeps it. */
		siteLimited?: boolean;
		now?: number;
	},
): Promise<{ expiresAt: string }> {
	const role = requireRole(input.role);
	const email = input.email.trim().toLowerCase();
	const now = input.now ?? Date.now();
	const createdAt = new Date(now).toISOString();
	const expiresAt = new Date(now + ORG_INVITE_TTL_MS).toISOString();
	const teamIds = input.teamIds;
	await db.transaction().execute(async (trx) => {
		await trx
			.insertInto("_emdash_org_invites")
			.values({
				org_id: input.orgId,
				email,
				role,
				invited_by: input.invitedBy,
				created_at: createdAt,
				expires_at: expiresAt,
				site_limited: input.siteLimited ? 1 : 0,
			})
			.onConflict((oc) =>
				oc.columns(["org_id", "email"]).doUpdateSet({
					role,
					invited_by: input.invitedBy,
					created_at: createdAt,
					expires_at: expiresAt,
					...(input.siteLimited === undefined ? {} : { site_limited: input.siteLimited ? 1 : 0 }),
				}),
			)
			.execute();
		if (!teamIds) return;
		await trx
			.deleteFrom("_emdash_org_invite_teams")
			.where("org_id", "=", input.orgId)
			.where("email", "=", email)
			.execute();
		if (teamIds.length === 0) return;
		await trx
			.insertInto("_emdash_org_invite_teams")
			.values(
				Array.from(new Set(teamIds), (teamId) => ({ org_id: input.orgId, email, team_id: teamId })),
			)
			.execute();
	});
	return { expiresAt };
}

/**
 * Restricts an invitations query to ones that can still be accepted. An
 * invitation without an expiry, written by code that predates it, lasts
 * {@link ORG_INVITE_TTL_MS} from when it was made.
 */
function unexpired(now: number) {
	const nowIso = new Date(now).toISOString();
	const legacyCutoff = new Date(now - ORG_INVITE_TTL_MS).toISOString();
	return (eb: ExpressionBuilder<ControlPlaneDatabase, "_emdash_org_invites">) =>
		eb.or([
			eb("expires_at", ">", nowIso),
			eb.and([eb("expires_at", "is", null), eb("created_at", ">", legacyCutoff)]),
		]);
}

/** Revokes an invitation. Returns false when there was none. */
export async function cancelOrgInvite(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	email: string,
): Promise<boolean> {
	const normalized = email.trim().toLowerCase();
	return db.transaction().execute(async (trx) => {
		await trx
			.deleteFrom("_emdash_org_invite_teams")
			.where("org_id", "=", orgId)
			.where("email", "=", normalized)
			.execute();
		await clearInviteAccess(trx, orgId, normalized);
		const result = await trx
			.deleteFrom("_emdash_org_invites")
			.where("org_id", "=", orgId)
			.where("email", "=", normalized)
			.executeTakeFirst();
		return result.numDeletedRows > 0n;
	});
}

/** Whether `email` has an unexpired invitation to any organization that hasn't been accepted yet. */
export async function hasPendingOrgInvite(
	db: Kysely<ControlPlaneDatabase>,
	email: string,
	now = Date.now(),
): Promise<boolean> {
	const invite = await db
		.selectFrom("_emdash_org_invites")
		.select("org_id")
		.where("email", "=", email.trim().toLowerCase())
		.where(unexpired(now))
		.executeTakeFirst();
	return invite !== undefined;
}

export interface AcceptedOrgInvite {
	orgId: string;
	role: RoleLevel;
	invitedBy: string | null;
	/** Teams of the organization the person joined with the invitation. */
	teamIds: string[];
	/** Site roles and extra access the invitation gave besides the company role. */
	access: AppliedInviteAccess;
}

/**
 * Turns unexpired invitations for `email` into memberships for `userId`, and
 * deletes every invitation for `email`, expired ones included. Returns the
 * number of organizations joined. Existing memberships keep their role. The
 * person also joins the teams each invitation names that still exist.
 * `onAccepted` runs after the memberships are written.
 */
export async function acceptOrgInvites(
	db: Kysely<ControlPlaneDatabase>,
	userId: string,
	email: string,
	options: { now?: number; onAccepted?: (invites: AcceptedOrgInvite[]) => Promise<void> } = {},
): Promise<number> {
	const normalized = email.trim().toLowerCase();
	const invites = await db
		.selectFrom("_emdash_org_invites")
		.select(["org_id", "role", "invited_by", "site_limited"])
		.where("email", "=", normalized)
		.where(unexpired(options.now ?? Date.now()))
		.execute();
	if (invites.length === 0) return 0;
	const inviteTeams = await db
		.selectFrom("_emdash_org_invite_teams as it")
		.innerJoin("_emdash_teams as t", (join) =>
			join.onRef("t.id", "=", "it.team_id").onRef("t.org_id", "=", "it.org_id"),
		)
		.select(["it.org_id", "it.team_id"])
		.where("it.email", "=", normalized)
		.where(
			"it.org_id",
			"in",
			invites.map((invite) => invite.org_id),
		)
		.execute();
	const pendingAccess = await Promise.all(
		invites.map((invite) => getInviteAccess(db, invite.org_id, normalized)),
	);
	const joined = new Set<string>();
	await db.transaction().execute(async (trx) => {
		for (const invite of invites) {
			// oxlint-disable-next-line no-await-in-loop -- as below
			const existing = await trx
				.selectFrom("_emdash_org_members")
				.select("role")
				.where("org_id", "=", invite.org_id)
				.where("user_id", "=", userId)
				.executeTakeFirst();
			if (!existing) joined.add(invite.org_id);
			// oxlint-disable-next-line no-await-in-loop -- a handful of invitations, inside one transaction
			await trx
				.insertInto("_emdash_org_members")
				.values({
					org_id: invite.org_id,
					user_id: userId,
					role: invite.role,
					site_limited: invite.site_limited,
				})
				.onConflict((oc) => oc.columns(["org_id", "user_id"]).doNothing())
				.execute();
		}
		if (inviteTeams.length > 0) {
			await trx
				.insertInto("_emdash_team_members")
				.values(inviteTeams.map((row) => ({ team_id: row.team_id, user_id: userId })))
				.onConflict((oc) => oc.columns(["team_id", "user_id"]).doNothing())
				.execute();
		}
		await trx.deleteFrom("_emdash_org_invite_teams").where("email", "=", normalized).execute();
		await clearInviteAccess(trx, null, normalized);
		await trx.deleteFrom("_emdash_org_invites").where("email", "=", normalized).execute();
	});
	const appliedAccess = await Promise.all(
		invites.map(async (invite, index) =>
			joined.has(invite.org_id)
				? applyInviteAccess(
						db,
						invite.org_id,
						userId,
						pendingAccess[index] ?? { sites: [], grants: [] },
						invite.invited_by,
					)
				: { sites: [], grants: [], skippedGrants: [] },
		),
	);
	await options.onAccepted?.(
		invites.map((invite, index) => ({
			orgId: invite.org_id,
			access: appliedAccess[index] ?? { sites: [], grants: [], skippedGrants: [] },
			role: toRoleLevel(invite.role),
			invitedBy: invite.invited_by,
			teamIds: inviteTeams.filter((row) => row.org_id === invite.org_id).map((row) => row.team_id),
		})),
	);
	return invites.length;
}

/** Whether `userId` is an Admin of at least one organization. */
export async function isOrgAdmin(
	db: Kysely<ControlPlaneDatabase>,
	userId: string,
): Promise<boolean> {
	const row = await db
		.selectFrom("_emdash_org_members")
		.select("org_id")
		.where("user_id", "=", userId)
		.where("role", ">=", Role.ADMIN)
		.executeTakeFirst();
	return row !== undefined;
}

export interface OrganizationSummary extends Organization {
	/** The viewer's role in the organization, or null for a deployment Admin who isn't a member. */
	role: RoleLevel | null;
	siteCount: number;
	memberCount: number;
}

/**
 * Organizations with their site and member counts: every organization when
 * `memberId` is null, otherwise the ones `memberId` belongs to.
 */
export async function listOrganizations(
	db: Kysely<ControlPlaneDatabase>,
	viewerId: string,
	options: {
		all: boolean;
		/** Organizations after this one in slug order. */
		after?: { slug: string; id: string };
		limit?: number;
		/** Matches the name or slug, ignoring case. */
		search?: string;
	},
): Promise<OrganizationSummary[]> {
	let query = db
		.selectFrom("_emdash_orgs as o")
		.leftJoin("_emdash_org_members as me", (join) =>
			join.onRef("me.org_id", "=", "o.id").on("me.user_id", "=", viewerId),
		)
		.select((eb) => [
			"o.id",
			"o.slug",
			"o.name",
			"me.role",
			eb
				.selectFrom("_emdash_sites as s")
				.whereRef("s.org_id", "=", "o.id")
				.select(eb.fn.countAll<number>().as("n"))
				.as("site_count"),
			eb
				.selectFrom("_emdash_org_members as m")
				.whereRef("m.org_id", "=", "o.id")
				.select(eb.fn.countAll<number>().as("n"))
				.as("member_count"),
		])
		.orderBy("o.slug")
		.orderBy("o.id");
	if (!options.all) query = query.where("me.user_id", "is not", null);
	const search = options.search?.trim().toLowerCase();
	if (search) {
		const pattern = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
		query = query.where((eb) =>
			eb.or([
				eb(eb.fn("lower", ["o.name"]), "like", sql<string>`${pattern} ESCAPE '\\'`),
				eb(eb.fn("lower", ["o.slug"]), "like", sql<string>`${pattern} ESCAPE '\\'`),
			]),
		);
	}
	const after = options.after;
	if (after) {
		query = query.where((eb) =>
			eb.or([
				eb("o.slug", ">", after.slug),
				eb.and([eb("o.slug", "=", after.slug), eb("o.id", ">", after.id)]),
			]),
		);
	}
	if (options.limit !== undefined) query = query.limit(options.limit);
	const rows = await query.execute();
	return rows.map((row) => ({
		id: row.id,
		slug: row.slug,
		name: row.name,
		role: row.role === null ? null : toRoleLevel(row.role),
		siteCount: Number(row.site_count ?? 0),
		memberCount: Number(row.member_count ?? 0),
	}));
}

export async function getOrganization(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<Organization | null> {
	const row = await db
		.selectFrom("_emdash_orgs")
		.select(["id", "slug", "name"])
		.where("id", "=", orgId)
		.executeTakeFirst();
	return row ?? null;
}

export async function renameOrganization(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	name: string,
): Promise<void> {
	const result = await db
		.updateTable("_emdash_orgs")
		.set({ name, updated_at: new Date().toISOString() })
		.where("id", "=", orgId)
		.executeTakeFirst();
	if (result.numUpdatedRows === 0n) {
		throw new MultiSiteError("NOT_FOUND", `Organization not found: ${orgId}`);
	}
}

/** A member's role in an organization, or null when they aren't a member. */
export async function orgRoleFor(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
): Promise<RoleLevel | null> {
	const row = await db
		.selectFrom("_emdash_org_members")
		.select("role")
		.where("org_id", "=", orgId)
		.where("user_id", "=", userId)
		.executeTakeFirst();
	return row ? toRoleLevel(row.role) : null;
}

export interface SiteDetail extends Site {
	hostnames: string[];
	/** The site's main hostname, or null while it has none. */
	primaryHostname: string | null;
	/** The site's content locales, or null when it uses every locale the deployment configures. */
	locales: string[] | null;
}

export async function getSite(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
): Promise<SiteDetail | null> {
	const [site] = await listSitesWhere(db, { siteId });
	return site ?? null;
}

export function listOrgSites(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<SiteDetail[]> {
	return listSitesWhere(db, { orgId });
}

async function listSitesWhere(
	db: Kysely<ControlPlaneDatabase>,
	filter: { siteId?: string; orgId?: string },
): Promise<SiteDetail[]> {
	let query = db
		.selectFrom("_emdash_sites as s")
		.leftJoin("_emdash_site_hosts as h", "h.site_id", "s.id")
		.select([
			"s.id",
			"s.org_id",
			"s.slug",
			"s.name",
			"s.database_ref",
			"s.storage_ref",
			"s.status",
			"s.locales",
			"h.hostname",
			"h.is_primary",
		])
		.orderBy("s.slug")
		.orderBy("h.is_primary", "desc")
		.orderBy("h.hostname");
	if (filter.siteId !== undefined) query = query.where("s.id", "=", filter.siteId);
	if (filter.orgId !== undefined) query = query.where("s.org_id", "=", filter.orgId);
	const rows = await query.execute();
	const sites = new Map<string, SiteDetail>();
	for (const row of rows) {
		let site = sites.get(row.id);
		if (!site) {
			site = {
				id: row.id,
				orgId: row.org_id,
				slug: row.slug,
				name: row.name,
				databaseRef: row.database_ref,
				storageRef: row.storage_ref,
				status: row.status,
				hostnames: [],
				primaryHostname: row.hostname ?? null,
				locales: parseSiteLocales(row.locales),
			};
			sites.set(row.id, site);
		}
		if (row.hostname) site.hostnames.push(row.hostname);
	}
	return [...sites.values()];
}

/**
 * Changes a site's name, status, hostnames, or content locales. The first
 * hostname becomes the primary one. `locales: null` returns the site to
 * every locale the deployment configures.
 */
export async function updateSite(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
	input: {
		name?: string;
		status?: Site["status"];
		hostnames?: string[];
		locales?: string[] | null;
	},
): Promise<void> {
	const hostnames = input.hostnames && [...new Set(input.hostnames.map(requireHostname))];
	await db.transaction().execute(async (trx) => {
		const result = await trx
			.updateTable("_emdash_sites")
			.set({
				...(input.name !== undefined ? { name: input.name } : {}),
				...(input.status !== undefined ? { status: input.status } : {}),
				...(input.locales !== undefined
					? { locales: input.locales === null ? null : JSON.stringify(input.locales) }
					: {}),
				updated_at: new Date().toISOString(),
			})
			.where("id", "=", siteId)
			.executeTakeFirst();
		if (result.numUpdatedRows === 0n) {
			throw new MultiSiteError("NOT_FOUND", `Site not found: ${siteId}`);
		}
		if (hostnames) {
			await trx.deleteFrom("_emdash_site_hosts").where("site_id", "=", siteId).execute();
			if (hostnames.length === 0) return;
			await trx
				.insertInto("_emdash_site_hosts")
				.values(
					hostnames.map((hostname, index) => ({
						hostname,
						site_id: siteId,
						is_primary: index === 0 ? 1 : 0,
					})),
				)
				.execute();
		}
	});
}

export interface OrgMember {
	userId: string;
	role: RoleLevel;
	/** Per-site roles that replace `role` on those sites. */
	/** Sites with a different role, or {@link NO_ACCESS}. */
	siteRoles: Array<{ siteId: string; role: SiteRoleLevel }>;
}

export async function listOrgMembers(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<OrgMember[]> {
	const [members, overrides] = await Promise.all([
		db
			.selectFrom("_emdash_org_members")
			.select(["user_id", "role"])
			.where("org_id", "=", orgId)
			.orderBy("created_at")
			.execute(),
		db
			.selectFrom("_emdash_site_role_overrides as o")
			.innerJoin("_emdash_sites as s", "s.id", "o.site_id")
			.select(["o.user_id", "o.site_id", "o.role"])
			.where("s.org_id", "=", orgId)
			.execute(),
	]);
	return members.map((member) => ({
		userId: member.user_id,
		role: toRoleLevel(member.role),
		siteRoles: overrides
			.filter((override) => override.user_id === member.user_id)
			.map((override) => ({ siteId: override.site_id, role: toSiteRoleLevel(override.role) })),
	}));
}

export interface OrgInvite {
	email: string;
	role: RoleLevel;
	createdAt: string;
	expiresAt: string;
	expired: boolean;
	invitedBy: string | null;
	/** Teams the person joins on accepting. */
	teamIds: string[];
}

/** An organization's invitations that haven't been accepted, including expired ones. */
export async function listOrgInvites(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	now = Date.now(),
): Promise<OrgInvite[]> {
	const [rows, teams] = await Promise.all([
		db
			.selectFrom("_emdash_org_invites")
			.select(["email", "role", "created_at", "expires_at", "invited_by"])
			.where("org_id", "=", orgId)
			.orderBy("created_at")
			.execute(),
		db
			.selectFrom("_emdash_org_invite_teams")
			.select(["email", "team_id"])
			.where("org_id", "=", orgId)
			.execute(),
	]);
	return rows.map((row) => {
		const expiresAt =
			row.expires_at ?? new Date(Date.parse(row.created_at) + ORG_INVITE_TTL_MS).toISOString();
		return {
			email: row.email,
			role: toRoleLevel(row.role),
			createdAt: row.created_at,
			expiresAt,
			expired: Date.parse(expiresAt) <= now,
			invitedBy: row.invited_by,
			teamIds: teams.filter((team) => team.email === row.email).map((team) => team.team_id),
		};
	});
}

export async function countOrgAdmins(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<number> {
	const row = await db
		.selectFrom("_emdash_org_members")
		.select((eb) => eb.fn.countAll<number>().as("n"))
		.where("org_id", "=", orgId)
		.where("role", ">=", 50)
		.executeTakeFirstOrThrow();
	return Number(row.n);
}
