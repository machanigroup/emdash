/**
 * Organizations, sites, and members of a multi-site deployment, managed on the
 * shared admin host. Deployment Admins (Admin in the control plane) manage
 * everything; organization Admins manage their organization's members.
 */

import {
	hasPermission,
	Role,
	toRoleLevel,
	type Permission,
	type RoleLevel,
} from "@emdash-cms/auth";
import { type Kysely, sql } from "kysely";

import type { EmDashConfig, MultiSiteConfig } from "../../astro/integration/runtime.js";
import {
	DEFAULT_SITE_REF,
	isControlPlaneDatabase,
	siteOrigin,
} from "../../astro/middleware/site.js";
import { revokeUserSessions } from "../../auth/user-sessions.js";
import { AuditRepository, type CreateAuditLogInput } from "../../database/repositories/audit.js";
import { MediaRepository } from "../../database/repositories/media.js";
import { OptionsRepository } from "../../database/repositories/options.js";
import {
	decodeCursor,
	encodeCursor,
	InvalidCursorError,
} from "../../database/repositories/types.js";
import type { Database } from "../../database/types.js";
import { getI18nConfig } from "../../i18n/config.js";
import { MultiSiteError } from "../../multisite/errors.js";
import { normalizeHostname } from "../../multisite/hosts.js";
import { importSiteAccounts, type SiteAccountImport } from "../../multisite/identity.js";
import { requireSiteLocales } from "../../multisite/locales.js";
import {
	cancelOrgInvite,
	clearSiteRoleOverride,
	countOrgAdmins,
	createOrganization,
	createSite,
	getOrganization,
	getSite,
	inviteToOrg,
	listOrganizations,
	listOrgInvites,
	listOrgMembers,
	listOrgSites,
	listSitesForUser,
	type OrgInvite,
	orgRoleFor,
	type OrganizationSummary,
	removeOrgMember,
	renameOrganization,
	setOrgMember,
	setSiteRoleOverride,
	type SiteDetail,
	updateSite,
} from "../../multisite/repository.js";
import type { ControlPlaneDatabase } from "../../multisite/types.js";
import type { ApiResult } from "../types.js";
import type { SharedMediaUrl } from "./shared-media.js";

export interface MultiSiteHandlerContext {
	controlPlane: Kysely<ControlPlaneDatabase>;
	/** The control plane's accounts, for member names and emails. */
	accounts: Kysely<Database>;
	config: MultiSiteConfig;
	/** The whole deployment config, for the database options site names resolve to. */
	deployment: EmDashConfig;
	/** Opens an active site's database, or null when the site isn't active. */
	siteDatabase: (siteId: string) => Promise<Kysely<Database> | null>;
	/**
	 * Invites an email to create an account on the admin host, returning the
	 * link to share when no email provider is configured.
	 */
	inviteAccount?: (
		email: string,
		organizationName: string,
		invitedBy: string,
	) => Promise<{ inviteUrl?: string }>;
	/** Drops this worker's cached hostnames after a site or hostname change. */
	invalidateHosts: () => void;
	/** The client address of the request, for the audit log. */
	actorIp?: string | null;
}

/** The signed-in user, with their role in the control plane. */
export interface MultiSiteActor {
	id: string;
	role: RoleLevel;
}

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(
	code: string,
	message: string,
	status?: number,
	details?: Record<string, unknown>,
): Failure {
	return {
		success: false,
		error: { code, message, ...(details ? { details } : {}) },
		...(status ? { status } : {}),
	};
}

function isDeploymentAdmin(actor: MultiSiteActor): boolean {
	return actor.role >= Role.ADMIN;
}

/**
 * Records a membership or invitation change in the control plane's audit log.
 * A failed write is logged and doesn't undo the change.
 */
async function audit(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	entry: Omit<CreateAuditLogInput, "actorId" | "actorIp" | "status">,
): Promise<void> {
	try {
		await new AuditRepository(ctx.accounts).log({
			...entry,
			actorId: actor.id,
			actorIp: ctx.actorIp ?? undefined,
			status: "success",
		});
	} catch (error) {
		console.error("[emdash:multisite] writing the audit log failed:", error);
	}
}

function fromError(error: unknown, fallback: string): Failure {
	if (error instanceof MultiSiteError) {
		switch (error.code) {
			case "NOT_FOUND":
				return fail("NOT_FOUND", error.message);
			case "NOT_A_MEMBER":
				return fail("NOT_A_MEMBER", error.message, 400);
			case "INVALID_DATABASE":
				return fail("VALIDATION_ERROR", error.message);
			default:
				return fail("VALIDATION_ERROR", error.message);
		}
	}
	console.error(`[emdash:multisite] ${fallback}:`, error);
	return fail("MULTISITE_ERROR", fallback, 500);
}

/** Null when `actor` may use `permission` in the organization, otherwise the failure to return. */
async function checkOrgPermission(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	permission: Permission,
): Promise<Failure | null> {
	const org = await getOrganization(ctx.controlPlane, orgId);
	if (!org) return fail("NOT_FOUND", "Organization not found");
	if (isDeploymentAdmin(actor)) return null;
	const role = await orgRoleFor(ctx.controlPlane, orgId, actor.id);
	if (role === null) return fail("NOT_FOUND", "Organization not found");
	if (!hasPermission({ role }, permission)) return fail("FORBIDDEN", "Insufficient permissions");
	return null;
}

function requireDeploymentPermission(
	actor: MultiSiteActor,
	permission: Permission,
): Failure | null {
	return hasPermission(actor, permission) ? null : fail("FORBIDDEN", "Insufficient permissions");
}

function siteUrl(ctx: MultiSiteHandlerContext, hostname: string | null): string | null {
	return hostname ? siteOrigin(hostname, ctx.config.adminUrl) : null;
}

/**
 * Names that a site's `databaseRef` and `storageRef` may use. A database
 * that is also the control-plane database is left out.
 */
export function availableRefs(
	config: MultiSiteConfig,
	deployment: EmDashConfig,
): { databases: string[]; storages: string[] } {
	return {
		databases: [DEFAULT_SITE_REF, ...Object.keys(config.databases)].filter(
			(ref) => !isControlPlaneDatabase(deployment, ref),
		),
		storages: [DEFAULT_SITE_REF, ...Object.keys(config.storages ?? {})],
	};
}

export interface SiteSwitcherItem {
	id: string;
	name: string;
	orgId: string;
	orgName: string;
	role: RoleLevel;
	/** The site's public address, or null while it has no hostname. */
	url: string | null;
	/**
	 * Absolute URL of the logo saved in the site's settings, or null when it has none or its media has no public
	 * address. Only present when the caller resolves logos.
	 */
	logoUrl?: string | null;
}

/** The logo saved in a site's settings. `url` is null when its media has no public address. */
export interface SiteLogo {
	mediaId: string;
	url: string | null;
}

/** The logo saved in a site's settings, or null when it has none, its media is gone, or the site isn't active. */
export async function siteLogo(
	ctx: MultiSiteHandlerContext,
	siteId: string,
	mediaUrls: (siteId: string) => Promise<SharedMediaUrl | null>,
): Promise<SiteLogo | null> {
	try {
		const [siteDb, urlFor] = await Promise.all([ctx.siteDatabase(siteId), mediaUrls(siteId)]);
		if (!siteDb) return null;
		const logo = await new OptionsRepository(siteDb).get("site:logo");
		if (typeof logo !== "object" || logo === null || !("mediaId" in logo)) return null;
		if (typeof logo.mediaId !== "string") return null;
		const media = await new MediaRepository(siteDb).findById(logo.mediaId);
		if (!media) return null;
		return { mediaId: media.id, url: urlFor ? urlFor(media.storageKey) : null };
	} catch (error) {
		console.error("[emdash:multisite] reading a site's logo failed:", error);
		return null;
	}
}

async function siteLogoUrl(
	ctx: MultiSiteHandlerContext,
	siteId: string,
	mediaUrls: (siteId: string) => Promise<SharedMediaUrl | null>,
): Promise<string | null> {
	return (await siteLogo(ctx, siteId, mediaUrls))?.url ?? null;
}

/**
 * The sites the user can manage, for the admin's site switcher. With `mediaUrls`, each site also carries the logo
 * saved in its settings.
 */
export async function handleListMySites(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	mediaUrls?: (siteId: string) => Promise<SharedMediaUrl | null>,
): Promise<ApiResult<{ items: SiteSwitcherItem[] }>> {
	const withLogos = async (items: SiteSwitcherItem[]) => {
		if (!mediaUrls) return items;
		const logos = await Promise.all(items.map((item) => siteLogoUrl(ctx, item.id, mediaUrls)));
		return items.map((item, index) => ({ ...item, logoUrl: logos[index] ?? null }));
	};
	try {
		if (isDeploymentAdmin(actor)) {
			const orgs = await listOrganizations(ctx.controlPlane, actor.id, { all: true });
			const items: SiteSwitcherItem[] = [];
			for (const org of orgs) {
				// oxlint-disable-next-line no-await-in-loop -- one query per organization, few organizations
				for (const site of await listOrgSites(ctx.controlPlane, org.id)) {
					if (site.status !== "active") continue;
					items.push({
						id: site.id,
						name: site.name,
						orgId: org.id,
						orgName: org.name,
						role: Role.ADMIN,
						url: siteUrl(ctx, site.primaryHostname),
					});
				}
			}
			return { success: true, data: { items: await withLogos(items) } };
		}
		const sites = await listSitesForUser(ctx.controlPlane, actor.id);
		const items: SiteSwitcherItem[] = [];
		for (const site of sites) {
			// oxlint-disable-next-line no-await-in-loop -- needs each site's primary hostname
			const detail = await getSite(ctx.controlPlane, site.id);
			items.push({
				id: site.id,
				name: site.name,
				orgId: site.orgId,
				orgName: site.orgName,
				role: site.role,
				url: siteUrl(ctx, detail?.primaryHostname ?? null),
			});
		}
		return { success: true, data: { items: await withLogos(items) } };
	} catch (error) {
		return fromError(error, "Failed to list sites");
	}
}

export async function handleListOrgs(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
): Promise<ApiResult<{ items: OrganizationSummary[]; canCreate: boolean; canMonitor: boolean }>> {
	try {
		const items = await listOrganizations(ctx.controlPlane, actor.id, {
			all: isDeploymentAdmin(actor),
		});
		return {
			success: true,
			data: {
				items,
				canCreate: hasPermission(actor, "orgs:create"),
				canMonitor: hasPermission(actor, "sites:manage"),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to list organizations");
	}
}

export async function handleCreateOrg(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	input: { slug: string; name: string },
): Promise<ApiResult<{ id: string }>> {
	const denied = requireDeploymentPermission(actor, "orgs:create");
	if (denied) return denied;
	try {
		const taken = await ctx.controlPlane
			.selectFrom("_emdash_orgs")
			.select("id")
			.where("slug", "=", input.slug)
			.executeTakeFirst();
		if (taken) return fail("SLUG_TAKEN", "An organization already uses this slug", 409);
		const org = await createOrganization(ctx.controlPlane, input);
		await setOrgMember(ctx.controlPlane, org.id, actor.id, Role.ADMIN);
		return { success: true, data: { id: org.id } };
	} catch (error) {
		return fromError(error, "Failed to create organization");
	}
}

export interface OrgDetail {
	id: string;
	slug: string;
	name: string;
	viewerRole: RoleLevel | null;
	canManageMembers: boolean;
	canManageSites: boolean;
	/**
	 * The content locales the deployment configures, which a site can narrow
	 * down. Null when it configures fewer than two.
	 */
	contentLocales: { defaultLocale: string; locales: string[] } | null;
	sites: Array<
		SiteDetail & {
			url: string | null;
			/** Present only when the caller resolves logos and the viewer can manage sites. */
			logo?: SiteLogo | null;
		}
	>;
	members: Array<{
		userId: string;
		email: string | null;
		name: string | null;
		role: RoleLevel;
		siteRoles: Array<{ siteId: string; role: RoleLevel }>;
	}>;
	invites: OrgInvite[];
}

export async function handleGetOrg(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	mediaUrls?: (siteId: string) => Promise<SharedMediaUrl | null>,
): Promise<ApiResult<OrgDetail>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:read");
		if (denied) return denied;
		const org = await getOrganization(ctx.controlPlane, orgId);
		if (!org) return fail("NOT_FOUND", "Organization not found");
		const viewerRole = await orgRoleFor(ctx.controlPlane, orgId, actor.id);
		const canManageMembers =
			isDeploymentAdmin(actor) ||
			(viewerRole !== null && hasPermission({ role: viewerRole }, "orgs:members"));
		const [sites, members, invites] = await Promise.all([
			listOrgSites(ctx.controlPlane, orgId),
			listOrgMembers(ctx.controlPlane, orgId),
			canManageMembers ? listOrgInvites(ctx.controlPlane, orgId) : Promise.resolve([]),
		]);
		const accounts =
			members.length > 0
				? await ctx.accounts
						.selectFrom("users")
						.select(["id", "email", "name"])
						.where(
							"id",
							"in",
							members.map((member) => member.userId),
						)
						.execute()
				: [];
		const byId = new Map(accounts.map((account) => [account.id, account]));
		const canManageSites = hasPermission(actor, "sites:manage");
		const logos =
			canManageSites && mediaUrls
				? await Promise.all(
						sites.map((site) =>
							site.status === "active" ? siteLogo(ctx, site.id, mediaUrls) : Promise.resolve(null),
						),
					)
				: null;
		const i18n = getI18nConfig();
		return {
			success: true,
			data: {
				...org,
				viewerRole,
				canManageMembers,
				canManageSites,
				contentLocales:
					i18n && i18n.locales.length > 1
						? { defaultLocale: i18n.defaultLocale, locales: [...i18n.locales] }
						: null,
				sites: sites.map((site, index) => ({
					...site,
					url: siteUrl(ctx, site.primaryHostname),
					...(logos ? { logo: logos[index] ?? null } : {}),
				})),
				members: members.map((member) => ({
					...member,
					email: byId.get(member.userId)?.email ?? null,
					name: byId.get(member.userId)?.name ?? null,
				})),
				invites,
			},
		};
	} catch (error) {
		return fromError(error, "Failed to load organization");
	}
}

export async function handleRenameOrg(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	name: string,
): Promise<ApiResult<{ id: string }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		await renameOrganization(ctx.controlPlane, orgId, name);
		return { success: true, data: { id: orgId } };
	} catch (error) {
		return fromError(error, "Failed to rename organization");
	}
}

/**
 * Refuses hostnames that `normalizeHostname` rejects, that another site
 * already answers on, or that name the admin host. Every offending hostname
 * is listed in the failure's details: `invalid`, or `conflicts` with the
 * name of the site that has each one.
 */
async function hostnameConflict(
	ctx: MultiSiteHandlerContext,
	hostnames: string[],
	siteId: string | null,
): Promise<Failure | null> {
	const invalid = hostnames.filter((hostname) => normalizeHostname(hostname) === null);
	if (invalid.length > 0) {
		return fail("VALIDATION_ERROR", `Not a valid hostname: ${invalid.join(", ")}`, 400, {
			invalid,
		});
	}
	const normalized = [
		...new Set(hostnames.map((hostname) => normalizeHostname(hostname) ?? hostname)),
	];
	if (normalized.length === 0) return null;
	const adminHostname = ctx.config.adminUrl ? new URL(ctx.config.adminUrl).hostname : null;
	if (adminHostname && normalized.includes(adminHostname)) {
		return fail("HOSTNAME_TAKEN", "The admin host can't also serve a site", 409, {
			conflicts: [{ hostname: adminHostname, siteId: null, siteName: null }],
		});
	}
	const taken = await ctx.controlPlane
		.selectFrom("_emdash_site_hosts as h")
		.innerJoin("_emdash_sites as s", "s.id", "h.site_id")
		.select(["h.hostname", "h.site_id", "s.name"])
		.where("h.hostname", "in", normalized)
		.execute();
	const conflicts = taken
		.filter((row) => row.site_id !== siteId)
		.map((row) => ({ hostname: row.hostname, siteId: row.site_id, siteName: row.name }));
	if (conflicts.length > 0) {
		const list = conflicts.map((conflict) => `${conflict.hostname} (${conflict.siteName})`);
		return fail("HOSTNAME_TAKEN", `Another site already uses ${list.join(", ")}`, 409, {
			conflicts,
		});
	}
	return null;
}

export async function handleCreateSite(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: {
		slug: string;
		name: string;
		databaseRef: string;
		storageRef?: string | null;
		hostnames: string[];
	},
): Promise<ApiResult<{ id: string }>> {
	const denied = requireDeploymentPermission(actor, "sites:manage");
	if (denied) return denied;
	try {
		if (!(await getOrganization(ctx.controlPlane, orgId))) {
			return fail("NOT_FOUND", "Organization not found");
		}
		const refs = availableRefs(ctx.config, ctx.deployment);
		if (!refs.databases.includes(input.databaseRef)) {
			return fail("VALIDATION_ERROR", `Unknown database "${input.databaseRef}"`);
		}
		if (input.storageRef && !refs.storages.includes(input.storageRef)) {
			return fail("VALIDATION_ERROR", `Unknown storage "${input.storageRef}"`);
		}
		const conflict = await hostnameConflict(ctx, input.hostnames, null);
		if (conflict) return conflict;
		const slugTaken = await ctx.controlPlane
			.selectFrom("_emdash_sites")
			.select("id")
			.where("org_id", "=", orgId)
			.where("slug", "=", input.slug)
			.executeTakeFirst();
		if (slugTaken)
			return fail("SLUG_TAKEN", "The organization already has a site with this slug", 409);
		const site = await createSite(ctx.controlPlane, { orgId, ...input });
		ctx.invalidateHosts();
		return { success: true, data: { id: site.id } };
	} catch (error) {
		return fromError(error, "Failed to create site");
	}
}

export async function handleUpdateSite(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
	input: {
		name?: string;
		status?: "active" | "disabled";
		hostnames?: string[];
		locales?: string[] | null;
	},
): Promise<ApiResult<{ id: string }>> {
	const denied = requireDeploymentPermission(actor, "sites:manage");
	if (denied) return denied;
	try {
		if (input.hostnames) {
			const conflict = await hostnameConflict(ctx, input.hostnames, siteId);
			if (conflict) return conflict;
		}
		let locales = input.locales;
		if (locales) {
			const i18n = getI18nConfig();
			locales = requireSiteLocales(locales, i18n);
			if (i18n && locales.length === i18n.locales.length) locales = null;
		}
		await updateSite(ctx.controlPlane, siteId, {
			...input,
			...(locales !== undefined ? { locales } : {}),
		});
		ctx.invalidateHosts();
		return { success: true, data: { id: siteId } };
	} catch (error) {
		return fromError(error, "Failed to update site");
	}
}

export function handleSiteRefs(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
): ApiResult<{ databases: string[]; storages: string[] }> {
	const denied = requireDeploymentPermission(actor, "sites:manage");
	if (denied) return denied;
	return { success: true, data: availableRefs(ctx.config, ctx.deployment) };
}

export async function handleAddMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { email: string; role: number },
): Promise<ApiResult<{ status: "added" | "invited"; inviteUrl?: string }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const role = toRoleLevel(input.role);
		const email = input.email.trim().toLowerCase();
		const account = await ctx.accounts
			.selectFrom("users")
			.select("id")
			.where("email", "=", email)
			.executeTakeFirst();
		if (!account) {
			const { expiresAt } = await inviteToOrg(ctx.controlPlane, {
				orgId,
				email,
				role,
				invitedBy: actor.id,
			});
			await audit(ctx, actor, {
				action: "org_invite_create",
				resourceType: "organization",
				resourceId: orgId,
				details: { email, role, expiresAt },
			});
			const org = await getOrganization(ctx.controlPlane, orgId);
			const invite = ctx.inviteAccount
				? await ctx.inviteAccount(email, org?.name ?? "EmDash", actor.id)
				: {};
			return { success: true, data: { status: "invited", ...invite } };
		}
		if ((await orgRoleFor(ctx.controlPlane, orgId, account.id)) !== null) {
			return fail("ALREADY_MEMBER", "This person is already a member", 409);
		}
		await setOrgMember(ctx.controlPlane, orgId, account.id, role);
		await audit(ctx, actor, {
			action: "org_member_add",
			resourceType: "organization",
			resourceId: orgId,
			details: { userId: account.id, email, role },
		});
		return { success: true, data: { status: "added" } };
	} catch (error) {
		return fromError(error, "Failed to add member");
	}
}

/** Refuses a change that would leave the organization without an Admin. */
async function keepsAnAdmin(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	userId: string,
	nextRole: RoleLevel | null,
): Promise<Failure | null> {
	const current = await orgRoleFor(ctx.controlPlane, orgId, userId);
	if (current === null) return fail("NOT_FOUND", "Member not found");
	if (current < Role.ADMIN || (nextRole !== null && nextRole >= Role.ADMIN)) return null;
	if ((await countOrgAdmins(ctx.controlPlane, orgId)) > 1) return null;
	return fail("LAST_ORG_ADMIN", "An organization needs at least one Admin", 409);
}

export async function handleUpdateMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	userId: string,
	roleInput: number,
): Promise<ApiResult<{ userId: string }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const role = toRoleLevel(roleInput);
		const blocked = await keepsAnAdmin(ctx, orgId, userId, role);
		if (blocked) return blocked;
		const previous = await orgRoleFor(ctx.controlPlane, orgId, userId);
		await setOrgMember(ctx.controlPlane, orgId, userId, role);
		await audit(ctx, actor, {
			action: "org_member_role_change",
			resourceType: "organization",
			resourceId: orgId,
			details: { userId, from: previous, to: role },
		});
		return { success: true, data: { userId } };
	} catch (error) {
		return fromError(error, "Failed to change member role");
	}
}

export async function handleRemoveMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	userId: string,
): Promise<ApiResult<{ userId: string; endedSessions: number }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const blocked = await keepsAnAdmin(ctx, orgId, userId, null);
		if (blocked) return blocked;
		await removeOrgMember(ctx.controlPlane, orgId, userId);
		const endedSessions = await endSiteSessions(
			ctx,
			await listOrgSites(ctx.controlPlane, orgId),
			userId,
		);
		await audit(ctx, actor, {
			action: "org_member_remove",
			resourceType: "organization",
			resourceId: orgId,
			details: { userId, endedSessions },
		});
		return { success: true, data: { userId, endedSessions } };
	} catch (error) {
		return fromError(error, "Failed to remove member");
	}
}

export async function handleCancelInvite(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	email: string,
): Promise<ApiResult<{ email: string }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		if (await cancelOrgInvite(ctx.controlPlane, orgId, email)) {
			await audit(ctx, actor, {
				action: "org_invite_revoke",
				resourceType: "organization",
				resourceId: orgId,
				details: { email: email.trim().toLowerCase() },
			});
		}
		return { success: true, data: { email } };
	} catch (error) {
		return fromError(error, "Failed to cancel invitation");
	}
}

/** Sets (`role` given) or clears (`role` null) a member's role on one site. */
export async function handleSetSiteRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
	userId: string,
	role: number | null,
): Promise<ApiResult<{ userId: string }>> {
	try {
		const site = await getSite(ctx.controlPlane, siteId);
		if (!site) return fail("NOT_FOUND", "Site not found");
		const denied = await checkOrgPermission(ctx, actor, site.orgId, "orgs:members");
		if (denied) return denied;
		if (role === null) await clearSiteRoleOverride(ctx.controlPlane, siteId, userId);
		else await setSiteRoleOverride(ctx.controlPlane, siteId, userId, role);
		return { success: true, data: { userId } };
	} catch (error) {
		return fromError(error, "Failed to change site role");
	}
}

/**
 * Copies an existing site's accounts into the control plane and its
 * organization, for a site that ran on its own before joining the deployment.
 * Deployment Admins only.
 */
export async function handleImportSiteAccounts(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
): Promise<ApiResult<SiteAccountImport>> {
	const denied = requireDeploymentPermission(actor, "sites:manage");
	if (denied) return denied;
	try {
		const site = await getSite(ctx.controlPlane, siteId);
		if (!site) return fail("NOT_FOUND", "Site not found");
		const siteDb = await ctx.siteDatabase(siteId);
		if (!siteDb)
			return fail("SITE_DISABLED", "Bring the site online before importing its accounts", 409);
		const result = await importSiteAccounts(ctx.controlPlane, ctx.accounts, siteDb, site.orgId);
		return { success: true, data: result };
	} catch (error) {
		return fromError(error, "Failed to import site accounts");
	}
}

/**
 * Revokes `userId`'s sessions on the sites' own hostnames, which sign-in
 * handoffs start. Returns how many were revoked. A site that can't be reached
 * is logged and skipped: its next request rechecks the user's access anyway.
 */
async function endSiteSessions(
	ctx: MultiSiteHandlerContext,
	sites: Array<{ id: string; status: string }>,
	userId: string,
): Promise<number> {
	const counts = await Promise.all(
		sites
			.filter((site) => site.status === "active")
			.map(async (site) => {
				try {
					const siteDb = await ctx.siteDatabase(site.id);
					return siteDb ? await revokeUserSessions(siteDb, userId) : 0;
				} catch (error) {
					console.error(`[emdash:multisite] ending sessions on site ${site.id} failed:`, error);
					return 0;
				}
			}),
	);
	return counts.reduce((sum, count) => sum + count, 0);
}

export interface PersonOrganization {
	orgId: string;
	orgName: string;
	role: RoleLevel;
	/** Sites of the organization where the person has a different role. */
	siteRoles: Array<{ siteId: string; siteName: string; role: RoleLevel }>;
}

export interface PersonSummary {
	userId: string;
	email: string;
	name: string | null;
	/** The person's deployment-wide role. Admin means a deployment Admin. */
	deploymentRole: RoleLevel;
	disabled: boolean;
	lastLoginAt: string | null;
	/** Sessions on the admin host that are still signed in. */
	activeSessions: number;
	organizations: PersonOrganization[];
}

const PEOPLE_DEFAULT_LIMIT = 50;
const PEOPLE_MAX_LIMIT = 100;
const PEOPLE_BATCH = 50;

function chunked<T>(items: T[], size: number): T[][] {
	const result: T[][] = [];
	for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
	return result;
}

/**
 * Everyone with an account on the admin host, with their organizations,
 * roles, last sign-in, and active sessions, ordered by email. Deployment
 * Admins see everyone; an organization Admin sees the members of the
 * organizations they administer, and only those memberships.
 */
export async function handleListPeople(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	input: { cursor?: string; limit?: number; search?: string; idleTimeoutMs: number },
): Promise<ApiResult<{ items: PersonSummary[]; nextCursor?: string; canManageSessions: boolean }>> {
	try {
		const deploymentAdmin = isDeploymentAdmin(actor);
		let orgScope: string[] | null = null;
		if (!deploymentAdmin) {
			const administered = await ctx.controlPlane
				.selectFrom("_emdash_org_members")
				.select("org_id")
				.where("user_id", "=", actor.id)
				.where("role", ">=", Role.ADMIN)
				.execute();
			if (administered.length === 0) return fail("FORBIDDEN", "Insufficient permissions");
			orgScope = administered.map((row) => row.org_id);
		}
		const limit = Math.min(Math.max(1, input.limit ?? PEOPLE_DEFAULT_LIMIT), PEOPLE_MAX_LIMIT);
		let query = ctx.accounts
			.selectFrom("users")
			.select(["id", "email", "name", "role", "disabled", "last_login_at"])
			.orderBy("email")
			.orderBy("id")
			.limit(limit + 1);
		if (orgScope) {
			query = query.where(
				"id",
				"in",
				sql<string>`(SELECT user_id FROM _emdash_org_members WHERE org_id IN (${sql.join(orgScope)}))`,
			);
		}
		const search = input.search?.trim().toLowerCase();
		if (search) {
			const pattern = `%${search.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
			query = query.where((eb) =>
				eb.or([
					eb(eb.fn("lower", ["email"]), "like", sql<string>`${pattern} ESCAPE '\\'`),
					eb(eb.fn("lower", ["name"]), "like", sql<string>`${pattern} ESCAPE '\\'`),
				]),
			);
		}
		if (input.cursor) {
			const { orderValue, id } = decodeCursor(input.cursor);
			query = query.where((eb) =>
				eb.or([
					eb("email", ">", orderValue),
					eb.and([eb("email", "=", orderValue), eb("id", ">", id)]),
				]),
			);
		}
		const rows = await query.execute();
		const page = rows.slice(0, limit);
		const ids = page.map((row) => row.id);
		const memberships: Array<{
			user_id: string;
			org_id: string;
			org_name: string;
			role: number;
		}> = [];
		const overrides: Array<{
			user_id: string;
			site_id: string;
			site_name: string;
			role: number;
			org_id: string;
		}> = [];
		const sessionCounts = new Map<string, number>();
		const now = Date.now();
		for (const batch of chunked(ids, PEOPLE_BATCH)) {
			let membershipQuery = ctx.controlPlane
				.selectFrom("_emdash_org_members as m")
				.innerJoin("_emdash_orgs as o", "o.id", "m.org_id")
				.select(["m.user_id", "m.org_id", "o.name as org_name", "m.role"])
				.where("m.user_id", "in", batch)
				.orderBy("o.name");
			let overrideQuery = ctx.controlPlane
				.selectFrom("_emdash_site_role_overrides as r")
				.innerJoin("_emdash_sites as s", "s.id", "r.site_id")
				.select(["r.user_id", "r.site_id", "s.name as site_name", "r.role", "s.org_id"])
				.where("r.user_id", "in", batch);
			if (orgScope) {
				membershipQuery = membershipQuery.where("m.org_id", "in", orgScope);
				overrideQuery = overrideQuery.where("s.org_id", "in", orgScope);
			}
			// oxlint-disable-next-line no-await-in-loop -- at most two batches per page
			const [batchMemberships, batchOverrides, batchSessions] = await Promise.all([
				membershipQuery.execute(),
				overrideQuery.execute(),
				ctx.accounts
					.selectFrom("_emdash_user_sessions")
					.select((eb) => ["user_id", eb.fn.countAll<number>().as("n")])
					.where("user_id", "in", batch)
					.where("revoked_at", "is", null)
					.where("expires_at", ">", new Date(now).toISOString())
					.where("last_seen_at", ">", new Date(now - input.idleTimeoutMs).toISOString())
					.groupBy("user_id")
					.execute()
					.catch((error: unknown) => {
						console.error("[emdash:multisite] counting sessions failed:", error);
						return [];
					}),
			]);
			memberships.push(...batchMemberships);
			overrides.push(...batchOverrides);
			for (const row of batchSessions) sessionCounts.set(row.user_id, Number(row.n));
		}
		const items: PersonSummary[] = page.map((row) => ({
			userId: row.id,
			email: row.email,
			name: row.name,
			deploymentRole: toRoleLevel(row.role),
			disabled: row.disabled === 1,
			lastLoginAt: row.last_login_at ?? null,
			activeSessions: sessionCounts.get(row.id) ?? 0,
			organizations: memberships
				.filter((membership) => membership.user_id === row.id)
				.map((membership) => ({
					orgId: membership.org_id,
					orgName: membership.org_name,
					role: toRoleLevel(membership.role),
					siteRoles: overrides
						.filter(
							(override) => override.user_id === row.id && override.org_id === membership.org_id,
						)
						.map((override) => ({
							siteId: override.site_id,
							siteName: override.site_name,
							role: toRoleLevel(override.role),
						})),
				})),
		}));
		const last = page.at(-1);
		return {
			success: true,
			data: {
				items,
				...(rows.length > limit && last ? { nextCursor: encodeCursor(last.email, last.id) } : {}),
				canManageSessions: hasPermission(actor, "users:manage"),
			},
		};
	} catch (error) {
		if (error instanceof InvalidCursorError) return fail("INVALID_CURSOR", "Invalid cursor", 400);
		return fromError(error, "Failed to list people");
	}
}

/**
 * Signs a person out everywhere: their admin-host sessions and their sessions
 * on the hostnames of the sites they can reach. Deployment Admins only.
 */
export async function handleEndPersonSessions(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	userId: string,
): Promise<ApiResult<{ revoked: number }>> {
	const denied = requireDeploymentPermission(actor, "users:manage");
	if (denied) return denied;
	try {
		const account = await ctx.accounts
			.selectFrom("users")
			.select("id")
			.where("id", "=", userId)
			.executeTakeFirst();
		if (!account) return fail("NOT_FOUND", "Person not found");
		const adminHost = await revokeUserSessions(ctx.accounts, userId);
		const sites = await listSitesForUser(ctx.controlPlane, userId);
		const onSites = await endSiteSessions(
			ctx,
			sites.map((site) => ({ id: site.id, status: "active" })),
			userId,
		);
		await audit(ctx, actor, {
			action: "session_revoke",
			resourceType: "user",
			resourceId: userId,
			details: { adminHost, sites: onSites },
		});
		return { success: true, data: { revoked: adminHost + onSites } };
	} catch (error) {
		return fromError(error, "Failed to sign the person out");
	}
}
