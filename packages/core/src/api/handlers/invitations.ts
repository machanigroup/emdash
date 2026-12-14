/**
 * One person's access to one company, set in a single repeat-safe call: the
 * invitation API the IT team's Console uses. It reuses the member, invitation,
 * site-role, team and grant handlers, so their permission checks, the
 * last-admin guard and their per-change audit entries all still apply, and
 * adds one summary audit entry per call.
 */

import { Role, toRoleLevel, type RoleLevel } from "@emdash-cms/auth";

import { hasRelation, parseObject } from "../../multisite/fga/model.js";
import { objectScope } from "../../multisite/fga/tuples.js";
import {
	getInviteAccess,
	type InviteGrant,
	type InviteSiteRole,
	setInviteGrants,
	setInviteSites,
} from "../../multisite/invite-access.js";
import { inviteToOrg, ORG_INVITE_TTL_MS, orgRoleFor } from "../../multisite/repository.js";
import {
	companyRoleKey,
	type GrantableRoleKey,
	NO_ACCESS,
	roleLevelFor,
	siteRoleKey,
	type SiteRoleLevel,
	toSiteRoleLevel,
} from "../../multisite/role-catalogue.js";
import { resolveEffectiveRole } from "../../multisite/roles.js";
import { emailInDomains } from "../../multisite/sign-in.js";
import type { ApiResult } from "../types.js";
import {
	adminLink,
	audit,
	checkOrgPermission,
	deliverInviteEmail,
	emailThrottled,
	fail,
	type Failure,
	fromError,
	handleAddMember,
	handleAddTeamMember,
	handleCancelInvite,
	handleGrantAccess,
	handleRemoveMember,
	handleRemoveTeamMember,
	handleResendInvite,
	handleRevokeAccess,
	handleSetSiteRole,
	handleUpdateMember,
	type InviteEmailDelivery,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
	resourceAccessOff,
} from "./multisite.js";

export type InvitationState = "pending" | "member" | "expired";

/** A site role: a role, or `no_access` for none on that site. */
export type InvitationSiteRole = GrantableRoleKey | "no_access";

export interface InvitationSiteInput {
	siteId: string;
	/** A different role on this site, `no_access`, or null for the company role. */
	role: InvitationSiteRole | null;
}

export interface InvitationInput {
	orgId: string;
	/** The company role: the role on every site of the company that `sites` doesn't set. */
	role: GrantableRoleKey;
	/** Every site with a different role. Omitted: unchanged. Sites left out go back to the company role. */
	sites?: InvitationSiteInput[];
	/** Extra access. Omitted: unchanged. */
	grants?: InviteGrant[];
	/** `merge` adds `grants` to what the person has; `replace` makes it exactly `grants`. */
	grantsMode?: "merge" | "replace";
	/** The company's teams the person is in. Omitted: unchanged. */
	teamIds?: string[];
	/** `on_change` emails a pending invitation when it is created or changed; members only with `always`. */
	notify?: "on_change" | "always" | "never";
	source?: { app: "console"; workspaceUserId?: string };
}

export interface InvitationSite {
	siteId: string;
	role: InvitationSiteRole;
}

export interface InvitationChanges {
	role: boolean;
	sites: boolean;
	grants: boolean;
	teams: boolean;
}

export interface Invitation {
	email: string;
	orgId: string;
	state: InvitationState;
	/** The account, once the person is a member. */
	userId: string | null;
	role: GrantableRoleKey;
	emdashRole: RoleLevel;
	sites: InvitationSite[];
	grants: InviteGrant[];
	teamIds: string[];
	/** When a pending invitation stops working; null for members. */
	expiresAt: string | null;
	/** What happened to the email, or `not_sent` when none was due or none could be sent. */
	emailDelivery?: InviteEmailDelivery | "not_sent";
	/** The personal sign-in link, only when no email went out. Never log it. */
	inviteUrl?: string;
	changed?: InvitationChanges;
	etag: string;
}

/** What the API knows about one person in one company. */
interface Snapshot {
	state: InvitationState;
	userId: string | null;
	role: RoleLevel;
	sites: InviteSiteRole[];
	grants: InviteGrant[];
	teamIds: string[];
	expiresAt: string | null;
}

export function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

function byKey<T>(items: T[], key: (item: T) => string): T[] {
	return [...items].toSorted((a, b) => key(a).localeCompare(key(b)));
}

const grantKey = (grant: InviteGrant) => `${grant.object}#${grant.relation}`;

async function accountId(ctx: MultiSiteHandlerContext, email: string): Promise<string | null> {
	const row = await ctx.accounts
		.selectFrom("users")
		.select("id")
		.where("email", "=", email)
		.executeTakeFirst();
	return row?.id ?? null;
}

async function memberSnapshot(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	userId: string,
	role: RoleLevel,
): Promise<Snapshot> {
	const [sites, tuples, teams] = await Promise.all([
		ctx.controlPlane
			.selectFrom("_emdash_site_role_overrides as o")
			.innerJoin("_emdash_sites as s", "s.id", "o.site_id")
			.select(["o.site_id", "o.role"])
			.where("s.org_id", "=", orgId)
			.where("o.user_id", "=", userId)
			.execute(),
		ctx.controlPlane
			.selectFrom("_emdash_fga_tuples")
			.select(["object_type", "object_id", "relation"])
			.where("org_id", "=", orgId)
			.where("subject_type", "=", "user")
			.where("subject_id", "=", userId)
			.where("subject_relation", "=", "")
			.execute(),
		ctx.controlPlane
			.selectFrom("_emdash_team_members as m")
			.innerJoin("_emdash_teams as t", "t.id", "m.team_id")
			.select("m.team_id")
			.where("t.org_id", "=", orgId)
			.where("m.user_id", "=", userId)
			.execute(),
	]);
	return {
		state: "member",
		userId,
		role,
		sites: byKey(
			sites.map((row) => ({ siteId: row.site_id, role: toSiteRoleLevel(row.role) })),
			(site) => site.siteId,
		),
		grants: byKey(
			tuples.map((row) => ({
				object: `${row.object_type}:${row.object_id}`,
				relation: row.relation,
			})),
			grantKey,
		),
		teamIds: teams.map((row) => row.team_id).toSorted(),
		expiresAt: null,
	};
}

async function snapshot(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	email: string,
	now = Date.now(),
): Promise<Snapshot | null> {
	const userId = await accountId(ctx, email);
	if (userId) {
		const role = await orgRoleFor(ctx.controlPlane, orgId, userId);
		if (role !== null) return memberSnapshot(ctx, orgId, userId, role);
	}
	const invite = await ctx.controlPlane
		.selectFrom("_emdash_org_invites")
		.select(["role", "created_at", "expires_at"])
		.where("org_id", "=", orgId)
		.where("email", "=", email)
		.executeTakeFirst();
	if (!invite) return null;
	const [access, teams] = await Promise.all([
		getInviteAccess(ctx.controlPlane, orgId, email),
		ctx.controlPlane
			.selectFrom("_emdash_org_invite_teams")
			.select("team_id")
			.where("org_id", "=", orgId)
			.where("email", "=", email)
			.execute(),
	]);
	const expiresAt =
		invite.expires_at ?? new Date(Date.parse(invite.created_at) + ORG_INVITE_TTL_MS).toISOString();
	return {
		state: Date.parse(expiresAt) <= now ? "expired" : "pending",
		userId: null,
		role: toRoleLevel(invite.role),
		sites: access.sites,
		grants: byKey(access.grants, grantKey),
		teamIds: teams.map((row) => row.team_id).toSorted(),
		expiresAt,
	};
}

async function etagOf(snap: Snapshot): Promise<string> {
	const data = new TextEncoder().encode(
		JSON.stringify([snap.state, snap.role, snap.sites, snap.grants, snap.teamIds, snap.expiresAt]),
	);
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
	const hex = Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
	return `"${hex}"`;
}

async function toInvitation(orgId: string, email: string, snap: Snapshot): Promise<Invitation> {
	return {
		email,
		orgId,
		state: snap.state,
		userId: snap.userId,
		role: companyRoleKey(snap.role),
		emdashRole: snap.role,
		sites: snap.sites.map((site) => ({ siteId: site.siteId, role: siteKey(site.role) })),
		grants: snap.grants,
		teamIds: snap.teamIds,
		expiresAt: snap.expiresAt,
		etag: await etagOf(snap),
	};
}

function siteKey(role: SiteRoleLevel): InvitationSiteRole {
	return role === NO_ACCESS ? "no_access" : siteRoleKey(role);
}

function siteLevel(role: InvitationSiteRole): SiteRoleLevel {
	return role === "no_access" ? NO_ACCESS : roleLevelFor(role);
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Null when the email is in the deployment's sign-in domains, or when it has none. */
function domainProblem(ctx: MultiSiteHandlerContext, email: string): Failure | null {
	const domains = ctx.config.signInDomains?.map((domain) => domain.trim().toLowerCase());
	if (!domains?.length || emailInDomains(email, domains)) return null;
	return fail(
		"DOMAIN_NOT_ALLOWED",
		"Only addresses in the deployment's sign-in domains can be invited this way",
		422,
	);
}

/** Checks the request against the company: its sites, teams and resources. */
async function inputProblem(
	ctx: MultiSiteHandlerContext,
	input: InvitationInput,
): Promise<Failure | null> {
	if (input.role === "site_admin") {
		return fail(
			"VALIDATION_ERROR",
			"Site admin is given on a site: set the company role and give site_admin in sites",
			400,
		);
	}
	if (input.sites?.some((site) => site.role === "company_admin")) {
		return fail("VALIDATION_ERROR", "Company admin is a company role, not a site role", 400);
	}
	if (input.role === "company_admin" && input.sites?.some((site) => site.role === "no_access")) {
		return fail("VALIDATION_ERROR", "A Company admin has access to every site of the company", 400);
	}
	const siteIds = [...new Set(input.sites?.map((site) => site.siteId) ?? [])];
	if (siteIds.length > 0) {
		const known = await ctx.controlPlane
			.selectFrom("_emdash_sites")
			.select("id")
			.where("org_id", "=", input.orgId)
			.where("id", "in", siteIds)
			.execute();
		if (known.length !== siteIds.length) {
			return fail("SITE_NOT_IN_ORG", "A site doesn't belong to the company", 404);
		}
	}
	const teamIds = [...new Set(input.teamIds ?? [])];
	if (teamIds.length > 0) {
		const known = await ctx.controlPlane
			.selectFrom("_emdash_teams")
			.select("id")
			.where("org_id", "=", input.orgId)
			.where("id", "in", teamIds)
			.execute();
		if (known.length !== teamIds.length) {
			return fail("TEAM_NOT_IN_ORG", "A team doesn't belong to the company", 404);
		}
	}
	const grants = input.grants ?? [];
	if (grants.length > 0 || input.grantsMode === "replace") {
		const off = resourceAccessOff(ctx);
		if (off) return { ...off, status: 422 };
	}
	for (const grant of grants) {
		const object = parseObject(grant.object);
		if (!object || !hasRelation(object.type, grant.relation)) {
			return fail("VALIDATION_ERROR", `Unknown resource or relation: ${grant.object}`, 400);
		}
		// oxlint-disable-next-line no-await-in-loop -- at most 50 grants, each its own lookup
		const scope = await objectScope(ctx.controlPlane, object);
		if (!scope || scope.orgId !== input.orgId) {
			return fail("RESOURCE_NOT_IN_ORG", `${grant.object} doesn't belong to the company`, 404);
		}
	}
	return null;
}

/** The active sites of the company the actor runs as Site admin without being a Company admin. */
async function siteAdminSitesOf(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
): Promise<string[]> {
	const orgRole = await orgRoleFor(ctx.controlPlane, orgId, actor.id);
	if (orgRole === null || orgRole >= Role.ADMIN) return [];
	const sites = await ctx.controlPlane
		.selectFrom("_emdash_sites")
		.select("id")
		.where("org_id", "=", orgId)
		.where("status", "=", "active")
		.orderBy("id")
		.execute();
	const own: string[] = [];
	for (const site of sites) {
		// oxlint-disable-next-line no-await-in-loop -- a company has a handful of sites
		const role = await resolveEffectiveRole(ctx.controlPlane, site.id, actor.id);
		if (role !== null && role >= Role.ADMIN) own.push(site.id);
	}
	return own;
}

const SITE_ADMIN_ONLY = "A Site admin can give access only to the sites they run";

/**
 * Null when a Site admin may make this change: a new or pending invitation
 * (not an existing member), no Company admin role and no teams, and access
 * only to the sites they run. Every other site of the company is set to no
 * access for them by {@link withOtherSitesClosed}.
 */
async function siteAdminProblem(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	input: InvitationInput,
	ownSites: readonly string[],
	current: Snapshot | null,
): Promise<Failure | null> {
	const own = new Set(ownSites);
	if (current?.state === "member") {
		return fail(
			"FORBIDDEN",
			"A Site admin can't change an existing member. Ask a Company admin.",
			403,
		);
	}
	if (current) {
		const allSites = await ctx.controlPlane
			.selectFrom("_emdash_sites")
			.select("id")
			.where("org_id", "=", orgId)
			.execute();
		const closed = new Set(
			current.sites.filter((site) => site.role === NO_ACCESS).map((site) => site.siteId),
		);
		if (allSites.some((site) => !own.has(site.id) && !closed.has(site.id))) {
			return fail("FORBIDDEN", SITE_ADMIN_ONLY, 403);
		}
	}
	if (input.role === "company_admin" || (input.teamIds?.length ?? 0) > 0) {
		return fail("FORBIDDEN", SITE_ADMIN_ONLY, 403);
	}
	if (input.grantsMode === "replace" && current?.grants.length) {
		return fail("FORBIDDEN", SITE_ADMIN_ONLY, 403);
	}
	const sites = input.sites ?? [];
	if (sites.some((site) => !own.has(site.siteId) && site.role !== "no_access")) {
		return fail("FORBIDDEN", SITE_ADMIN_ONLY, 403);
	}
	for (const grant of input.grants ?? []) {
		const object = parseObject(grant.object);
		// oxlint-disable-next-line no-await-in-loop -- at most 50 grants
		const scope = object ? await objectScope(ctx.controlPlane, object) : null;
		if (!scope?.siteId || !own.has(scope.siteId)) return fail("FORBIDDEN", SITE_ADMIN_ONLY, 403);
	}
	return null;
}

/** The request's sites, with every company site the Site admin doesn't run set to no access. */
async function withOtherSitesClosed(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	input: InvitationInput,
	ownSites: readonly string[],
): Promise<InvitationSiteInput[]> {
	const own = new Set(ownSites);
	const listed = (input.sites ?? []).filter((site) => own.has(site.siteId));
	const others = await ctx.controlPlane
		.selectFrom("_emdash_sites")
		.select("id")
		.where("org_id", "=", orgId)
		.execute();
	return [
		...listed,
		...others
			.filter((site) => !own.has(site.id))
			.map((site) => ({ siteId: site.id, role: "no_access" as const })),
	];
}

/**
 * Keeps the "limited to these sites" mark in step with who last set the
 * person's access: a Site admin's invitation keeps it, and a company-level
 * change clears it (for a member, only when it sets their sites), so sites
 * the company adds later follow the company role again.
 */
async function markSiteLimited(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	email: string,
	current: Snapshot,
	bySiteAdmin: boolean,
	input: InvitationInput,
): Promise<void> {
	if (current.state === "member") {
		if (bySiteAdmin || !input.sites || !current.userId) return;
		await ctx.controlPlane
			.updateTable("_emdash_org_members")
			.set({ site_limited: 0 })
			.where("org_id", "=", orgId)
			.where("user_id", "=", current.userId)
			.execute();
		return;
	}
	await ctx.controlPlane
		.updateTable("_emdash_org_invites")
		.set({ site_limited: bySiteAdmin ? 1 : 0 })
		.where("org_id", "=", orgId)
		.where("email", "=", email)
		.execute();
}

function isFailure<T>(result: ApiResult<T>): result is Failure {
	return !result.success;
}

interface Desired {
	role: RoleLevel;
	sites: InviteSiteRole[];
	grants: InviteGrant[];
	teamIds: string[];
}

function desiredFrom(input: InvitationInput, current: Snapshot | null): Desired {
	const sites = input.sites
		? byKey(
				input.sites.flatMap((site) =>
					site.role === null ? [] : [{ siteId: site.siteId, role: siteLevel(site.role) }],
				),
				(site) => site.siteId,
			)
		: (current?.sites ?? []);
	let grants = current?.grants ?? [];
	if (input.grants) {
		const merged = new Map(
			(input.grantsMode === "replace" ? [] : grants).map((grant) => [grantKey(grant), grant]),
		);
		for (const grant of input.grants) merged.set(grantKey(grant), grant);
		grants = byKey([...merged.values()], grantKey);
	}
	return {
		role: roleLevelFor(input.role),
		sites,
		grants,
		teamIds: input.teamIds ? [...new Set(input.teamIds)].toSorted() : (current?.teamIds ?? []),
	};
}

function changesBetween(current: Snapshot | null, desired: Desired): InvitationChanges {
	return {
		role: !current || current.role !== desired.role,
		sites: !sameJson(current?.sites ?? [], desired.sites),
		grants: !sameJson(current?.grants ?? [], desired.grants),
		teams: !sameJson(current?.teamIds ?? [], desired.teamIds),
	};
}

const anyChange = (changes: InvitationChanges) =>
	changes.role || changes.sites || changes.grants || changes.teams;

/** Applies site roles, grants and teams to a member through the existing handlers. */
async function applyToMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	userId: string,
	from: { sites: InviteSiteRole[]; grants: InviteGrant[]; teamIds: string[] },
	to: Desired,
): Promise<Failure | null> {
	const fromSites = new Map(from.sites.map((site) => [site.siteId, site.role]));
	const toSites = new Map(to.sites.map((site) => [site.siteId, site.role]));
	for (const siteId of new Set([...fromSites.keys(), ...toSites.keys()])) {
		const next = toSites.get(siteId) ?? null;
		if ((fromSites.get(siteId) ?? null) === next) continue;
		// oxlint-disable-next-line no-await-in-loop -- one handler call per changed site, in order
		const result = await handleSetSiteRole(ctx, actor, siteId, userId, next);
		if (isFailure(result)) return result;
	}
	const fromGrants = new Set(from.grants.map(grantKey));
	const toGrants = new Set(to.grants.map(grantKey));
	const subject = `user:${userId}`;
	for (const grant of to.grants) {
		if (fromGrants.has(grantKey(grant))) continue;
		// oxlint-disable-next-line no-await-in-loop -- as above
		const result = await handleGrantAccess(ctx, actor, orgId, { ...grant, subject });
		if (isFailure(result)) return result;
	}
	for (const grant of from.grants) {
		if (toGrants.has(grantKey(grant))) continue;
		// oxlint-disable-next-line no-await-in-loop -- as above
		const result = await handleRevokeAccess(ctx, actor, orgId, { ...grant, subject });
		if (isFailure(result)) return result;
	}
	for (const teamId of to.teamIds) {
		if (from.teamIds.includes(teamId)) continue;
		// oxlint-disable-next-line no-await-in-loop -- as above
		const result = await handleAddTeamMember(ctx, actor, orgId, teamId, userId);
		if (isFailure(result)) return result;
	}
	for (const teamId of from.teamIds) {
		if (to.teamIds.includes(teamId)) continue;
		// oxlint-disable-next-line no-await-in-loop -- as above
		const result = await handleRemoveTeamMember(ctx, actor, orgId, teamId, userId);
		if (isFailure(result)) return result;
	}
	return null;
}

function compact(snap: Snapshot | null) {
	if (!snap) return null;
	return {
		state: snap.state,
		role: snap.role,
		sites: snap.sites,
		grants: snap.grants,
		teamIds: snap.teamIds,
	};
}

async function auditSummary(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	action: "invitation_upsert" | "invitation_resend" | "invitation_revoke",
	orgId: string,
	email: string,
	source: InvitationInput["source"] | undefined,
	details: Record<string, unknown>,
): Promise<void> {
	await audit(ctx, actor, {
		action,
		resourceType: "organization",
		resourceId: orgId,
		details: {
			email,
			via: source?.app ?? "admin",
			...(source?.workspaceUserId ? { workspaceUserId: source.workspaceUserId } : {}),
			...details,
		},
	});
}

export interface UpsertInvitationResult {
	invitation: Invitation;
	created: boolean;
}

/**
 * Creates or updates one person's access to one company, keyed by the
 * company and the lowercased email. Sending the same request again changes
 * nothing and sends no email. With `ifMatch`, refuses when the access
 * changed since it was read.
 *
 * A Site admin who isn't a Company admin may invite people to the sites they
 * run: the invitation then gives no access to the company's other sites.
 */
export async function handleUpsertInvitation(
	ctx: MultiSiteHandlerContext,
	caller: MultiSiteActor,
	emailInput: string,
	request: InvitationInput,
	options: { ifMatch?: string | null } = {},
): Promise<ApiResult<UpsertInvitationResult>> {
	let actor = caller;
	let input = request;
	try {
		const email = normalizeEmail(emailInput);
		const orgId = input.orgId;
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		const refused = domainProblem(ctx, email) ?? (await inputProblem(ctx, input));
		let current = denied ? null : await snapshot(ctx, orgId, email);
		let siteAdminSites: string[] | null = null;
		if (denied) {
			const ownSites = await siteAdminSitesOf(ctx, actor, orgId);
			if (ownSites.length === 0) return denied;
			if (refused) return refused;
			current = await snapshot(ctx, orgId, email);
			const outside = await siteAdminProblem(ctx, orgId, input, ownSites, current);
			if (outside) return outside;
			siteAdminSites = ownSites;
			input = { ...input, sites: await withOtherSitesClosed(ctx, orgId, input, ownSites) };
			actor = { ...actor, siteAdminDelegation: { orgId } };
		}
		if (refused) return refused;

		if (options.ifMatch && (!current || (await etagOf(current)) !== options.ifMatch)) {
			return fail("ETAG_MISMATCH", "The access changed since it was read. Read it again.", 409);
		}
		const desired = desiredFrom(input, current);
		const changed = changesBetween(current, desired);
		const notify = input.notify ?? "on_change";
		let emailDelivery: InviteEmailDelivery | "not_sent" = "not_sent";
		let inviteUrl: string | undefined;

		if (!current) {
			const added = await handleAddMember(ctx, actor, orgId, {
				email,
				role: desired.role,
				teamIds: desired.teamIds,
				notify: notify !== "never",
				siteLimited: siteAdminSites !== null,
			});
			if (isFailure(added)) return added;
			if (added.data.status === "invited") {
				await ctx.controlPlane.transaction().execute(async (trx) => {
					await setInviteSites(trx, orgId, email, desired.sites);
					await setInviteGrants(trx, orgId, email, desired.grants);
				});
			} else {
				const userId = await accountId(ctx, email);
				if (userId) {
					const failed = await applyToMember(
						ctx,
						actor,
						orgId,
						userId,
						{ sites: [], grants: [], teamIds: desired.teamIds },
						desired,
					);
					if (failed) return failed;
				}
			}
			emailDelivery = added.data.emailDelivery ?? "not_sent";
			inviteUrl = added.data.inviteUrl;
		} else if (current.state === "member" && current.userId) {
			if (changed.role) {
				const updated = await handleUpdateMember(ctx, actor, orgId, current.userId, desired.role);
				if (isFailure(updated)) return updated;
			}
			const failed = await applyToMember(ctx, actor, orgId, current.userId, current, desired);
			if (failed) return failed;
			if (notify === "always") {
				const org = await ctx.controlPlane
					.selectFrom("_emdash_orgs")
					.select(["id", "name"])
					.where("id", "=", orgId)
					.executeTakeFirstOrThrow();
				emailDelivery =
					(await deliverInviteEmail(ctx, actor, org, {
						to: email,
						url: adminLink(ctx),
						role: desired.role,
						kind: "added",
						expiresAt: null,
					})) ?? "not_sent";
			}
		} else {
			const renew = current.state === "expired" || changed.role || changed.teams;
			const sendEmail =
				notify === "always" || (notify === "on_change" && (renew || anyChange(changed)));
			if (sendEmail) {
				const throttled = await emailThrottled(ctx, orgId);
				if (throttled) return throttled;
			}
			let expiresAt = current.expiresAt;
			if (renew) {
				expiresAt = (
					await inviteToOrg(ctx.controlPlane, {
						orgId,
						email,
						role: desired.role,
						invitedBy: actor.id,
						teamIds: desired.teamIds,
					})
				).expiresAt;
				await audit(ctx, actor, {
					action: "org_invite_create",
					resourceType: "organization",
					resourceId: orgId,
					details: { email, role: desired.role, expiresAt, teamIds: desired.teamIds },
				});
			}
			if (changed.sites || changed.grants) {
				await ctx.controlPlane.transaction().execute(async (trx) => {
					if (changed.sites) await setInviteSites(trx, orgId, email, desired.sites);
					if (changed.grants) await setInviteGrants(trx, orgId, email, desired.grants);
				});
			}
			if (sendEmail || (notify === "never" && (renew || anyChange(changed)))) {
				const url = ctx.inviteAccount ? await ctx.inviteAccount(email, actor.id) : null;
				if (sendEmail) {
					const org = await ctx.controlPlane
						.selectFrom("_emdash_orgs")
						.select(["id", "name"])
						.where("id", "=", orgId)
						.executeTakeFirstOrThrow();
					emailDelivery =
						(await deliverInviteEmail(ctx, actor, org, {
							to: email,
							url: url ?? adminLink(ctx),
							role: desired.role,
							kind: "invite",
							expiresAt,
						})) ?? "not_sent";
				}
				if (url && emailDelivery !== "sent") inviteUrl = url;
			}
		}

		if (current) await markSiteLimited(ctx, orgId, email, current, siteAdminSites !== null, input);
		const after = await snapshot(ctx, orgId, email);
		if (!after) return fail("MULTISITE_ERROR", "The invitation couldn't be read back", 500);
		const created = !current;
		if (created || anyChange(changed) || emailDelivery !== "not_sent") {
			await auditSummary(ctx, actor, "invitation_upsert", orgId, email, input.source, {
				...(siteAdminSites ? { asSiteAdminOf: siteAdminSites } : {}),
				created,
				changed,
				before: compact(current),
				after: compact(after),
				emailDelivery,
			});
		}
		const invitation = await toInvitation(orgId, email, after);
		return {
			success: true,
			data: {
				created,
				invitation: {
					...invitation,
					emailDelivery,
					...(inviteUrl ? { inviteUrl } : {}),
					changed: created ? { role: true, sites: true, grants: true, teams: true } : changed,
				},
			},
		};
	} catch (error) {
		return fromError(error, "Failed to save the invitation");
	}
}

/** One person's access to one company. */
export async function handleGetInvitation(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	emailInput: string,
): Promise<ApiResult<Invitation>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const email = normalizeEmail(emailInput);
		const snap = await snapshot(ctx, orgId, email);
		if (!snap) return fail("NOT_FOUND", "No invitation or membership for this address");
		return { success: true, data: await toInvitation(orgId, email, snap) };
	} catch (error) {
		return fromError(error, "Failed to read the invitation");
	}
}

/**
 * Revokes a pending invitation. With `removeAccess`, also removes a member
 * from the company, through the member handler and its last-admin guard.
 */
export async function handleRevokeInvitation(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	emailInput: string,
	options: { removeAccess?: boolean; source?: InvitationInput["source"] } = {},
): Promise<ApiResult<{ email: string; orgId: string; state: "revoked" | "removed" }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const email = normalizeEmail(emailInput);
		const snap = await snapshot(ctx, orgId, email);
		if (!snap) return fail("NOT_FOUND", "No invitation or membership for this address");
		if (snap.state === "member") {
			if (!options.removeAccess || !snap.userId) {
				return fail(
					"IS_MEMBER",
					"This person is already a member. Pass removeAccess=true to remove them.",
					409,
				);
			}
			const removed = await handleRemoveMember(ctx, actor, orgId, snap.userId);
			if (isFailure(removed)) return removed;
		} else {
			const cancelled = await handleCancelInvite(ctx, actor, orgId, email);
			if (isFailure(cancelled)) return cancelled;
		}
		const state = snap.state === "member" ? "removed" : "revoked";
		await auditSummary(ctx, actor, "invitation_revoke", orgId, email, options.source, {
			state,
			before: compact(snap),
		});
		return { success: true, data: { email, orgId, state } };
	} catch (error) {
		return fromError(error, "Failed to revoke the invitation");
	}
}

/** Renews a pending or expired invitation for 7 days and emails it again. */
export async function handleResendInvitation(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	emailInput: string,
	options: { source?: InvitationInput["source"] } = {},
): Promise<ApiResult<Invitation>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const email = normalizeEmail(emailInput);
		const before = await snapshot(ctx, orgId, email);
		if (!before) return fail("NOT_FOUND", "No invitation for this address");
		if (before.state === "member") {
			return fail("IS_MEMBER", "This person is already a member", 409);
		}
		const resent = await handleResendInvite(ctx, actor, orgId, email);
		if (isFailure(resent)) return resent;
		const after = await snapshot(ctx, orgId, email);
		if (!after) return fail("NOT_FOUND", "No invitation for this address");
		const emailDelivery = resent.data.emailDelivery ?? "not_sent";
		await auditSummary(ctx, actor, "invitation_resend", orgId, email, options.source, {
			expiresAt: after.expiresAt,
			emailDelivery,
		});
		return {
			success: true,
			data: {
				...(await toInvitation(orgId, email, after)),
				emailDelivery,
				...(resent.data.inviteUrl ? { inviteUrl: resent.data.inviteUrl } : {}),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to resend the invitation");
	}
}

export interface InvitationSummary {
	email: string;
	orgId: string;
	state: InvitationState;
	userId: string | null;
	role: GrantableRoleKey;
	emdashRole: RoleLevel;
	expiresAt: string | null;
}

export interface InvitationListInput {
	state?: InvitationState | "all";
	orgId?: string;
	q?: string;
	cursor?: string;
	limit?: number;
}

function encodeListCursor(item: { orgId: string; email: string }): string {
	return btoa(JSON.stringify([item.orgId, item.email]));
}

function decodeListCursor(cursor: string): [string, string] | null {
	try {
		const value: unknown = JSON.parse(atob(cursor));
		if (
			Array.isArray(value) &&
			value.length === 2 &&
			typeof value[0] === "string" &&
			typeof value[1] === "string"
		) {
			return [value[0], value[1]];
		}
	} catch {
		// Falls through to null.
	}
	return null;
}

/** The companies whose people the actor manages. */
async function managedOrgIds(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
): Promise<string[]> {
	if (actor.role >= Role.ADMIN) {
		return (await ctx.controlPlane.selectFrom("_emdash_orgs").select("id").execute()).map(
			(row) => row.id,
		);
	}
	return (
		await ctx.controlPlane
			.selectFrom("_emdash_org_members")
			.select("org_id")
			.where("user_id", "=", actor.id)
			.where("role", ">=", Role.ADMIN)
			.execute()
	).map((row) => row.org_id);
}

const ID_CHUNK = 200;

/** Orders by code unit, the same order the cursor compares in. */
function compareKeys(a: [string, string], b: [string, string]): number {
	if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
	if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
	return 0;
}

/**
 * Invitations and memberships across the companies the actor manages, by
 * company and email. Pending ones by default. Site roles, grants and teams
 * are on each one's own GET.
 */
export async function handleListInvitations(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	input: InvitationListInput,
	now = Date.now(),
): Promise<ApiResult<{ items: InvitationSummary[]; nextCursor?: string }>> {
	try {
		const state = input.state ?? "pending";
		const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
		const after = input.cursor ? decodeListCursor(input.cursor) : null;
		if (input.cursor && !after) return fail("INVALID_CURSOR", "Invalid cursor", 400);
		let orgIds: string[];
		if (input.orgId) {
			const denied = await checkOrgPermission(ctx, actor, input.orgId, "orgs:members");
			if (denied) return denied;
			orgIds = [input.orgId];
		} else {
			orgIds = await managedOrgIds(ctx, actor);
		}
		if (orgIds.length === 0) return { success: true, data: { items: [] } };

		const items: InvitationSummary[] = [];
		if (state !== "member") {
			const invites = await ctx.controlPlane
				.selectFrom("_emdash_org_invites")
				.select(["org_id", "email", "role", "created_at", "expires_at"])
				.where("org_id", "in", orgIds)
				.execute();
			for (const invite of invites) {
				const expiresAt =
					invite.expires_at ??
					new Date(Date.parse(invite.created_at) + ORG_INVITE_TTL_MS).toISOString();
				const inviteState: InvitationState = Date.parse(expiresAt) <= now ? "expired" : "pending";
				if (state !== "all" && state !== inviteState) continue;
				const role = toRoleLevel(invite.role);
				items.push({
					email: invite.email,
					orgId: invite.org_id,
					state: inviteState,
					userId: null,
					role: companyRoleKey(role),
					emdashRole: role,
					expiresAt,
				});
			}
		}
		if (state === "member" || state === "all") {
			const members = await ctx.controlPlane
				.selectFrom("_emdash_org_members")
				.select(["org_id", "user_id", "role"])
				.where("org_id", "in", orgIds)
				.execute();
			const userIds = [...new Set(members.map((member) => member.user_id))];
			const emails = new Map<string, string>();
			for (let index = 0; index < userIds.length; index += ID_CHUNK) {
				// oxlint-disable-next-line no-await-in-loop -- chunked to stay under bind-parameter limits
				const rows = await ctx.accounts
					.selectFrom("users")
					.select(["id", "email"])
					.where("id", "in", userIds.slice(index, index + ID_CHUNK))
					.execute();
				for (const row of rows) emails.set(row.id, normalizeEmail(row.email));
			}
			for (const member of members) {
				const email = emails.get(member.user_id);
				if (!email) continue;
				const role = toRoleLevel(member.role);
				items.push({
					email,
					orgId: member.org_id,
					state: "member",
					userId: member.user_id,
					role: companyRoleKey(role),
					emdashRole: role,
					expiresAt: null,
				});
			}
		}
		const q = input.q?.trim().toLowerCase();
		const sorted = items
			.filter((item) => !q || item.email.includes(q))
			.filter(
				(item) =>
					!after || item.orgId > after[0] || (item.orgId === after[0] && item.email > after[1]),
			)
			.toSorted((a, b) => compareKeys([a.orgId, a.email], [b.orgId, b.email]));
		const page = sorted.slice(0, limit);
		const last = page.at(-1);
		return {
			success: true,
			data: {
				items: page,
				...(sorted.length > limit && last ? { nextCursor: encodeListCursor(last) } : {}),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to list invitations");
	}
}
