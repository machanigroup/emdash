/**
 * Organizations, sites, and members of a multi-site deployment, managed on the
 * shared admin host. Deployment Admins (Admin in the control plane) manage
 * everything; organization Admins manage their organization's members.
 */

import {
	type EmailMessage,
	hasPermission,
	Role,
	toRoleLevel,
	type Permission,
	type RoleLevel,
} from "@emdash-cms/auth";
import { type Kysely, sql, type Transaction } from "kysely";
import { encodeTime } from "ulidx";

import type { EmDashConfig, MultiSiteConfig } from "../../astro/integration/runtime.js";
import {
	DEFAULT_SITE_REF,
	isControlPlaneDatabase,
	siteOrigin,
} from "../../astro/middleware/site.js";
import { checkRateLimit, peekRateLimit } from "../../auth/rate-limit.js";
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
import {
	assignRole,
	createRole,
	type CustomRole,
	type CustomRoleInput,
	deleteRole,
	getRole,
	listOrgRoles,
	type RoleAssignmentTarget,
	unassignRole,
	updateRole,
} from "../../multisite/custom-roles.js";
import { MultiSiteError } from "../../multisite/errors.js";
import { type CheckResult, createFgaEvaluator } from "../../multisite/fga/evaluator.js";
import {
	mapCustomRolesToAccess,
	type RoleMappingReport,
} from "../../multisite/fga/from-custom-roles.js";
import {
	type FgaObject,
	type FgaTuple,
	formatObject,
	formatSubject,
	hasRelation,
	parseObject,
	parseSubject,
} from "../../multisite/fga/model.js";
import {
	deleteTuple,
	objectScope,
	readTuples,
	type StoredTuple,
	writeTuple,
} from "../../multisite/fga/tuples.js";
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
	ORG_INVITE_TTL_MS,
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
import { NO_ACCESS, type SiteRoleLevel, toSiteRoleLevel } from "../../multisite/role-catalogue.js";
import {
	addTeamMember,
	createTeam,
	deleteTeam,
	getTeam,
	listOrgTeams,
	removeTeamMember,
	requireOrgTeams,
	type Team,
	updateTeam,
} from "../../multisite/teams.js";
import type { ControlPlaneDatabase } from "../../multisite/types.js";
import {
	composeInviteEmail,
	type InviteEmailBrand,
	type InviteEmailCompany,
} from "../invite-email.js";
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
	 * Invites an email to create an account on the admin host. Returns the
	 * invitation link, or null when an account already uses the email.
	 */
	inviteAccount?: (email: string, invitedBy: string) => Promise<string | null>;
	/** Writes and sends invitation emails. */
	mail?: InviteMail;
	/** Drops this worker's cached hostnames after a site or hostname change. */
	invalidateHosts: () => void;
	/** The client address of the request, for the audit log. */
	actorIp?: string | null;
}

/** Sends one message through the email pipeline. */
export type InviteEmailSender = (message: EmailMessage) => Promise<void>;

/** What the admin host needs to write and send invitation emails. */
export interface InviteMail {
	/**
	 * The function that sends one message through the email pipeline, or null
	 * when no email provider is active.
	 */
	sender: () => Promise<InviteEmailSender | null>;
	brand: InviteEmailBrand;
	/** The sign-in provider the email names, such as "Google"; null when there's a choice. */
	provider: string | null;
	/** The locale the email is written in. */
	locale: () => Promise<string>;
	/** Resolves a site's media URLs, for the logos of the companies an invitation names. */
	mediaUrls?: (siteId: string) => Promise<SharedMediaUrl | null>;
}

/**
 * Invitation emails one organization can send per minute and in any 24 hours,
 * and the whole deployment in any 24 hours. They keep a Google Workspace
 * sender (about 2,000 messages a day) clear of its limits.
 */
export const INVITE_EMAIL_LIMITS = { perMinute: 30, perDay: 500, deploymentPerDay: 1500 };

const MINUTE_SECONDS = 60;
const TRAILING_SLASH = /\/$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What happened to an invitation email: sent; held back by the daily limit or
 * the per-minute limit; or refused by the email provider.
 */
export type InviteEmailDelivery = "sent" | "daily_limit" | "rate_limited" | "failed";

/** The signed-in user, with their role in the control plane. */
export interface MultiSiteActor {
	id: string;
	role: RoleLevel;
	/**
	 * Set only by the invitations API for a Site admin, after it checked the
	 * change stays inside the sites they run: lets that one call manage
	 * members (`orgs:members`) of this one organization.
	 */
	siteAdminDelegation?: { orgId: string };
}

export type Failure = Extract<ApiResult<never>, { success: false }>;

export function fail(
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
export async function audit(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	entry: Omit<CreateAuditLogInput, "actorId" | "actorIp" | "status">,
	status: "success" | "failure" = "success",
): Promise<void> {
	try {
		await new AuditRepository(ctx.accounts).log({
			...entry,
			actorId: actor.id,
			actorIp: ctx.actorIp ?? undefined,
			status,
		});
	} catch (error) {
		console.error("[emdash:multisite] writing the audit log failed:", error);
	}
}

export function fromError(error: unknown, fallback: string): Failure {
	if (error instanceof MultiSiteError) {
		switch (error.code) {
			case "NOT_FOUND":
				return fail("NOT_FOUND", error.message);
			case "NOT_A_MEMBER":
				return fail("NOT_A_MEMBER", error.message, 400);
			case "SLUG_TAKEN":
				return fail("SLUG_TAKEN", error.message, 409);
			case "UNKNOWN_TEAM":
			case "INVALID_TUPLE":
				return fail("VALIDATION_ERROR", error.message, 400);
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
export async function checkOrgPermission(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	permission: Permission,
): Promise<Failure | null> {
	const org = await getOrganization(ctx.controlPlane, orgId);
	if (!org) return fail("NOT_FOUND", "Organization not found");
	if (isDeploymentAdmin(actor)) return null;
	if (permission === "orgs:members" && actor.siteAdminDelegation?.orgId === orgId) return null;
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

const ORGS_DEFAULT_LIMIT = 50;
const ORGS_MAX_LIMIT = 100;

/**
 * The organizations the user can see, in slug order. With a cursor, limit or search, one page
 * of them and the cursor of the next; without, all of them.
 */
export async function handleListOrgs(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	page: { cursor?: string; limit?: number; search?: string } = {},
): Promise<
	ApiResult<{
		items: OrganizationSummary[];
		nextCursor?: string;
		canCreate: boolean;
		canMonitor: boolean;
	}>
> {
	try {
		const paged =
			page.cursor !== undefined || page.limit !== undefined || page.search !== undefined;
		const limit = Math.min(Math.max(1, page.limit ?? ORGS_DEFAULT_LIMIT), ORGS_MAX_LIMIT);
		const after = page.cursor ? decodeCursor(page.cursor) : null;
		const rows = await listOrganizations(ctx.controlPlane, actor.id, {
			all: isDeploymentAdmin(actor),
			...(paged
				? {
						after: after ? { slug: after.orderValue, id: after.id } : undefined,
						limit: limit + 1,
						search: page.search,
					}
				: {}),
		});
		const items = paged ? rows.slice(0, limit) : rows;
		const last = items.at(-1);
		return {
			success: true,
			data: {
				items,
				...(paged && rows.length > limit && last
					? { nextCursor: encodeCursor(last.slug, last.id) }
					: {}),
				canCreate: hasPermission(actor, "orgs:create"),
				canMonitor: hasPermission(actor, "sites:manage"),
			},
		};
	} catch (error) {
		if (error instanceof InvalidCursorError) return fail("INVALID_CURSOR", "Invalid cursor", 400);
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
		avatarUrl: string | null;
		/** When they last signed in, or null if never. */
		lastLoginAt: string | null;
		role: RoleLevel;
		siteRoles: Array<{ siteId: string; role: SiteRoleLevel }>;
	}>;
	invites: OrgInvite[];
	/** The organization's teams, ordered by name. */
	teams: Team[];
	/** The organization's custom roles with who holds them, ordered by name. */
	roles: CustomRole[];
	/** Whether adding members sends them an invitation email: an email provider is active and the viewer manages members. */
	inviteEmail: boolean;
	/** Whether the viewer manages resource access here: `multiSite.resourceAccess` is on and they manage members. */
	resourceAccess: boolean;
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
		const [sites, members, invites, teams, roles] = await Promise.all([
			listOrgSites(ctx.controlPlane, orgId),
			listOrgMembers(ctx.controlPlane, orgId),
			canManageMembers ? listOrgInvites(ctx.controlPlane, orgId) : Promise.resolve([]),
			listOrgTeams(ctx.controlPlane, orgId),
			listOrgRoles(ctx.controlPlane, orgId),
		]);
		const accounts =
			members.length > 0
				? await ctx.accounts
						.selectFrom("users")
						.select(["id", "email", "name", "avatar_url", "last_login_at"])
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
					avatarUrl: byId.get(member.userId)?.avatar_url ?? null,
					lastLoginAt: byId.get(member.userId)?.last_login_at ?? null,
				})),
				invites,
				teams,
				roles,
				inviteEmail: canManageMembers && Boolean(await ctx.mail?.sender()),
				resourceAccess: canManageMembers && ctx.deployment.multiSite?.resourceAccess === true,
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

type EmailBudget =
	| { allowed: true }
	| { allowed: false; scope: "day" }
	| { allowed: false; scope: "minute"; retryAfter: number };

function orgEmailSubject(orgId: string): string {
	return `org:${orgId}`;
}

/**
 * Invitation emails sent since `since`, by one organization or (with null) the
 * whole deployment, counted from the audit log entries each sent email
 * writes. Audit log IDs are ULIDs, so they sort by when they were written.
 */
async function emailsSentSince(
	ctx: MultiSiteHandlerContext,
	orgId: string | null,
	since: number,
): Promise<number> {
	let query = ctx.accounts
		.selectFrom("audit_logs")
		.select((eb) => eb.fn.countAll<number>().as("n"))
		.where("action", "in", ["org_invite_email_send", "org_invite_email_test"])
		.where("id", ">=", `${encodeTime(since, 10)}${"0".repeat(16)}`);
	if (orgId) {
		query = query.where("resource_type", "=", "organization").where("resource_id", "=", orgId);
	}
	const row = await query.executeTakeFirst();
	return Number(row?.n ?? 0);
}

/** Whether the organization can send another invitation email now, without counting one. */
async function inviteEmailBudget(
	ctx: MultiSiteHandlerContext,
	orgId: string,
): Promise<EmailBudget> {
	const dayAgo = Date.now() - DAY_MS;
	const [minute, day, deployment] = await Promise.all([
		peekRateLimit(ctx.accounts, orgEmailSubject(orgId), "invite-email:minute", MINUTE_SECONDS),
		emailsSentSince(ctx, orgId, dayAgo),
		emailsSentSince(ctx, null, dayAgo),
	]);
	if (day >= INVITE_EMAIL_LIMITS.perDay || deployment >= INVITE_EMAIL_LIMITS.deploymentPerDay) {
		return { allowed: false, scope: "day" };
	}
	if (minute >= INVITE_EMAIL_LIMITS.perMinute) {
		const retryAfter = MINUTE_SECONDS - (Math.floor(Date.now() / 1000) % MINUTE_SECONDS);
		return { allowed: false, scope: "minute", retryAfter: Math.max(1, retryAfter) };
	}
	return { allowed: true };
}

async function countInviteEmail(ctx: MultiSiteHandlerContext, orgId: string): Promise<void> {
	await checkRateLimit(
		ctx.accounts,
		orgEmailSubject(orgId),
		"invite-email:minute",
		INVITE_EMAIL_LIMITS.perMinute,
		MINUTE_SECONDS,
	);
}

/**
 * The failure to return before changing anything when the organization has
 * sent its invitation emails for this minute. The caller waits `retryAfter`
 * seconds and tries again, so a long list goes out in batches instead of
 * stopping partway.
 */
export async function emailThrottled(
	ctx: MultiSiteHandlerContext,
	orgId: string,
): Promise<Failure | null> {
	if (!(await ctx.mail?.sender())) return null;
	const budget = await inviteEmailBudget(ctx, orgId);
	if (budget.allowed || budget.scope !== "minute") return null;
	return fail(
		"RATE_LIMITED",
		"This organization has sent as many invitation emails as it can this minute",
		429,
		{ retryAfter: budget.retryAfter },
	);
}

interface InviteEmailDetails {
	to: string;
	url: string;
	role: RoleLevel;
	kind: "invite" | "added";
	expiresAt: string | null;
	test?: boolean;
}

/** The invitation email for one person, written in the admin's branding. */
async function writeInviteEmail(
	ctx: MultiSiteHandlerContext,
	mail: InviteMail,
	actor: MultiSiteActor,
	org: { id: string; name: string },
	details: InviteEmailDetails,
): Promise<EmailMessage> {
	const [inviter, sites, locale] = await Promise.all([
		ctx.accounts
			.selectFrom("users")
			.select(["name", "email"])
			.where("id", "=", actor.id)
			.executeTakeFirst(),
		listOrgSites(ctx.controlPlane, org.id),
		mail.locale(),
	]);
	const active = sites.filter((site) => site.status === "active");
	const mediaUrls = mail.mediaUrls;
	const logos = mediaUrls
		? await Promise.all(active.map((site) => siteLogoUrl(ctx, site.id, mediaUrls)))
		: [];
	const companies: InviteEmailCompany[] = active.map((site, index) => ({
		name: site.name,
		logoUrl: logos[index] ?? null,
	}));
	return composeInviteEmail({
		to: details.to,
		url: details.url,
		locale,
		brand: mail.brand,
		companies,
		values: {
			organizationName: org.name,
			inviterName: inviter?.name || inviter?.email || null,
			role: details.role,
			provider: mail.provider,
			kind: details.kind,
			test: details.test,
			expiresAt: details.expiresAt,
		},
	});
}

/**
 * Sends one invitation email within the organization's limits and records it
 * in the audit log. Returns undefined when no email provider is active. The
 * message and its link are never logged.
 */
export async function deliverInviteEmail(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	org: { id: string; name: string },
	details: InviteEmailDetails,
): Promise<InviteEmailDelivery | undefined> {
	const mail = ctx.mail;
	const send = mail ? await mail.sender() : null;
	if (!mail || !send) return undefined;
	const budget = await inviteEmailBudget(ctx, org.id);
	if (!budget.allowed) return budget.scope === "day" ? "daily_limit" : "rate_limited";
	await countInviteEmail(ctx, org.id);
	try {
		await send(await writeInviteEmail(ctx, mail, actor, org, details));
	} catch (error) {
		console.error(
			"[emdash:multisite] sending an invitation email failed:",
			error instanceof Error ? error.message : error,
		);
		return "failed";
	}
	await audit(ctx, actor, {
		action: details.test ? "org_invite_email_test" : "org_invite_email_send",
		resourceType: "organization",
		resourceId: org.id,
		details: {
			email: details.to,
			kind: details.kind,
			role: details.role,
			...(details.expiresAt ? { expiresAt: details.expiresAt } : {}),
		},
	});
	return "sent";
}

/** Where an email's button goes for someone who signs in without an invitation link. */
export function adminLink(ctx: MultiSiteHandlerContext): string {
	if (ctx.mail) return ctx.mail.brand.homeUrl;
	return ctx.config.adminUrl
		? `${ctx.config.adminUrl.replace(TRAILING_SLASH, "")}/_emdash/admin`
		: "/_emdash/admin";
}

export interface AddMemberResult {
	status: "added" | "invited";
	/** The account invitation link to share by hand: present when no email went out. */
	inviteUrl?: string;
	/** What happened to the invitation email. Absent when no email provider is active. */
	emailDelivery?: InviteEmailDelivery;
}

/**
 * Adds a member by email, or invites the email when no account uses it yet.
 * With an email provider active, the person gets an invitation email.
 * `teamIds` puts the person in those teams of the organization, straight
 * away or when they accept the invitation.
 */
export async function handleAddMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: {
		email: string;
		role: number;
		teamIds?: string[];
		notify?: boolean;
		/** A Site admin's invitation: sites created later give the person no access. */
		siteLimited?: boolean;
	},
): Promise<ApiResult<AddMemberResult>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const teamIds = await requireOrgTeams(ctx.controlPlane, orgId, input.teamIds ?? []);
		const teamDetails = teamIds.length > 0 ? { teamIds } : {};
		const throttled = await emailThrottled(ctx, orgId);
		if (throttled) return throttled;
		const org = await getOrganization(ctx.controlPlane, orgId);
		if (!org) return fail("NOT_FOUND", "Organization not found");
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
				teamIds,
				siteLimited: input.siteLimited === true,
			});
			await audit(ctx, actor, {
				action: "org_invite_create",
				resourceType: "organization",
				resourceId: orgId,
				details: { email, role, expiresAt, ...teamDetails },
			});
			const inviteUrl = ctx.inviteAccount ? await ctx.inviteAccount(email, actor.id) : null;
			const emailDelivery =
				input.notify === false
					? undefined
					: await deliverInviteEmail(ctx, actor, org, {
							to: email,
							url: inviteUrl ?? adminLink(ctx),
							role,
							kind: "invite",
							expiresAt,
						});
			return {
				success: true,
				data: {
					status: "invited",
					...(inviteUrl && emailDelivery !== "sent" ? { inviteUrl } : {}),
					...(emailDelivery ? { emailDelivery } : {}),
				},
			};
		}
		if ((await orgRoleFor(ctx.controlPlane, orgId, account.id)) !== null) {
			return fail("ALREADY_MEMBER", "This person is already a member", 409);
		}
		await setOrgMember(ctx.controlPlane, orgId, account.id, role, {
			siteLimited: input.siteLimited === true,
		});
		await audit(ctx, actor, {
			action: "org_member_add",
			resourceType: "organization",
			resourceId: orgId,
			details: { userId: account.id, email, role, ...teamDetails },
		});
		for (const teamId of teamIds) {
			// oxlint-disable-next-line no-await-in-loop -- a few teams, each with its own audit entry
			if (await addTeamMember(ctx.controlPlane, teamId, account.id)) {
				// oxlint-disable-next-line no-await-in-loop -- as above
				await audit(ctx, actor, {
					action: "team_member_add",
					resourceType: "team",
					resourceId: teamId,
					details: { orgId, userId: account.id },
				});
			}
		}
		const emailDelivery =
			input.notify === false
				? undefined
				: await deliverInviteEmail(ctx, actor, org, {
						to: email,
						url: adminLink(ctx),
						role,
						kind: "added",
						expiresAt: null,
					});
		return {
			success: true,
			data: { status: "added", ...(emailDelivery ? { emailDelivery } : {}) },
		};
	} catch (error) {
		return fromError(error, "Failed to add member");
	}
}

export interface ResendInviteResult {
	email: string;
	/** When the renewed invitation expires. */
	expiresAt: string;
	/** The account invitation link to share by hand: present when no email went out. */
	inviteUrl?: string;
	/** What happened to the invitation email. Absent when no email provider is active. */
	emailDelivery?: InviteEmailDelivery;
}

/**
 * Renews a pending invitation for another {@link ORG_INVITE_TTL_MS} and, with
 * an email provider active, sends the invitation email again.
 */
export async function handleResendInvite(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	emailInput: string,
): Promise<ApiResult<ResendInviteResult>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const email = emailInput.trim().toLowerCase();
		const invite = await ctx.controlPlane
			.selectFrom("_emdash_org_invites")
			.select("role")
			.where("org_id", "=", orgId)
			.where("email", "=", email)
			.executeTakeFirst();
		if (!invite) return fail("NOT_FOUND", "Invitation not found");
		const throttled = await emailThrottled(ctx, orgId);
		if (throttled) return throttled;
		const org = await getOrganization(ctx.controlPlane, orgId);
		if (!org) return fail("NOT_FOUND", "Organization not found");
		const role = toRoleLevel(invite.role);
		const { expiresAt } = await inviteToOrg(ctx.controlPlane, {
			orgId,
			email,
			role,
			invitedBy: actor.id,
		});
		await audit(ctx, actor, {
			action: "org_invite_renew",
			resourceType: "organization",
			resourceId: orgId,
			details: { email, role, expiresAt },
		});
		const inviteUrl = ctx.inviteAccount ? await ctx.inviteAccount(email, actor.id) : null;
		const emailDelivery = await deliverInviteEmail(ctx, actor, org, {
			to: email,
			url: inviteUrl ?? adminLink(ctx),
			role,
			kind: "invite",
			expiresAt,
		});
		return {
			success: true,
			data: {
				email,
				expiresAt,
				...(inviteUrl && emailDelivery !== "sent" ? { inviteUrl } : {}),
				...(emailDelivery ? { emailDelivery } : {}),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to resend invitation");
	}
}

export interface InviteEmailPreview {
	subject: string;
	html: string;
	text: string;
	/** Whether an email provider is active, so invitations and test copies are sent. */
	canSend: boolean;
}

/** The address a preview shows when no recipient is given. */
const PREVIEW_RECIPIENT = "name@example.com";

/**
 * The invitation email as `email` would receive it, without sending it or
 * creating an invitation. Its button opens the admin.
 */
export async function handlePreviewInviteEmail(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { role: number; email?: string },
): Promise<ApiResult<InviteEmailPreview>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const mail = ctx.mail;
		if (!mail) return fail("NOT_CONFIGURED", "Invitation emails aren't available here", 404);
		const org = await getOrganization(ctx.controlPlane, orgId);
		if (!org) return fail("NOT_FOUND", "Organization not found");
		const message = await writeInviteEmail(ctx, mail, actor, org, {
			to: input.email?.trim().toLowerCase() || PREVIEW_RECIPIENT,
			url: adminLink(ctx),
			role: toRoleLevel(input.role),
			kind: "invite",
			expiresAt: new Date(Date.now() + ORG_INVITE_TTL_MS).toISOString(),
		});
		return {
			success: true,
			data: {
				subject: message.subject,
				html: message.html ?? "",
				text: message.text,
				canSend: Boolean(await mail.sender()),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to preview the invitation email");
	}
}

/**
 * Sends the signed-in admin a copy of the invitation email, addressed to
 * them. Its button opens the admin; it carries no invitation.
 */
export async function handleSendTestInviteEmail(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { role: number },
): Promise<ApiResult<{ to: string; emailDelivery: InviteEmailDelivery }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		if (!(await ctx.mail?.sender())) {
			return fail(
				"EMAIL_NOT_CONFIGURED",
				"No email provider is active. Set one up in Settings, Email.",
				409,
			);
		}
		const org = await getOrganization(ctx.controlPlane, orgId);
		if (!org) return fail("NOT_FOUND", "Organization not found");
		const account = await ctx.accounts
			.selectFrom("users")
			.select("email")
			.where("id", "=", actor.id)
			.executeTakeFirst();
		if (!account?.email) return fail("NOT_FOUND", "Your account has no email address");
		const emailDelivery = await deliverInviteEmail(ctx, actor, org, {
			to: account.email,
			url: adminLink(ctx),
			role: toRoleLevel(input.role),
			kind: "invite",
			expiresAt: new Date(Date.now() + ORG_INVITE_TTL_MS).toISOString(),
			test: true,
		});
		return { success: true, data: { to: account.email, emailDelivery: emailDelivery ?? "failed" } };
	} catch (error) {
		return fromError(error, "Failed to send the test email");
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
		await removeOrgMember(ctx.controlPlane, orgId, userId, (trx, grants) =>
			auditRemovedGrants(trx, ctx, actor, orgId, grants, "member_removed"),
		);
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
		if (role === NO_ACCESS) {
			const orgRole = await orgRoleFor(ctx.controlPlane, site.orgId, userId);
			if (orgRole !== null && orgRole >= Role.ADMIN) {
				return fail(
					"VALIDATION_ERROR",
					"A Company admin has access to every site of the company",
					400,
				);
			}
		}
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
	siteRoles: Array<{ siteId: string; siteName: string; role: SiteRoleLevel }>;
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
							role: toSiteRoleLevel(override.role),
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

export interface TeamList {
	items: Team[];
	/** Whether the viewer can create, change, and delete the organization's teams. */
	canManage: boolean;
}

/** An organization's teams, for anyone in the organization and deployment Admins. */
export async function handleListTeams(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
): Promise<ApiResult<TeamList>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:read");
		if (denied) return denied;
		const canManage = (await checkOrgPermission(ctx, actor, orgId, "orgs:members")) === null;
		return {
			success: true,
			data: { items: await listOrgTeams(ctx.controlPlane, orgId), canManage },
		};
	} catch (error) {
		return fromError(error, "Failed to list teams");
	}
}

/** The team when it belongs to the organization, after checking that the actor manages its members. */
async function managedTeam(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	teamId: string,
): Promise<Team | Failure> {
	const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
	if (denied) return denied;
	const team = await getTeam(ctx.controlPlane, teamId);
	if (!team || team.orgId !== orgId) return fail("NOT_FOUND", "Team not found");
	return team;
}

function isFailure(value: Team | Failure): value is Failure {
	return "success" in value;
}

export async function handleCreateTeam(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { name: string; slug: string },
): Promise<ApiResult<Team>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const team = await createTeam(ctx.controlPlane, { orgId, ...input });
		await audit(ctx, actor, {
			action: "team_create",
			resourceType: "team",
			resourceId: team.id,
			details: { orgId, name: team.name, slug: team.slug },
		});
		return { success: true, data: team };
	} catch (error) {
		return fromError(error, "Failed to create team");
	}
}

/** Renames a team or changes its slug. */
export async function handleUpdateTeam(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	teamId: string,
	input: { name?: string; slug?: string },
): Promise<ApiResult<Team>> {
	try {
		const team = await managedTeam(ctx, actor, orgId, teamId);
		if (isFailure(team)) return team;
		await updateTeam(ctx.controlPlane, teamId, input);
		const updated = await getTeam(ctx.controlPlane, teamId);
		if (!updated) return fail("NOT_FOUND", "Team not found");
		await audit(ctx, actor, {
			action: "team_update",
			resourceType: "team",
			resourceId: teamId,
			details: {
				orgId,
				from: { name: team.name, slug: team.slug },
				to: { name: updated.name, slug: updated.slug },
			},
		});
		return { success: true, data: updated };
	} catch (error) {
		return fromError(error, "Failed to update team");
	}
}

/** Deletes a team. Its members stay in the organization. */
export async function handleDeleteTeam(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	teamId: string,
): Promise<ApiResult<{ id: string }>> {
	try {
		const team = await managedTeam(ctx, actor, orgId, teamId);
		if (isFailure(team)) return team;
		await deleteTeam(ctx.controlPlane, teamId, (trx, grants) =>
			auditRemovedGrants(trx, ctx, actor, orgId, grants, "team_deleted"),
		);
		await audit(ctx, actor, {
			action: "team_delete",
			resourceType: "team",
			resourceId: teamId,
			details: { orgId, name: team.name, slug: team.slug, memberIds: team.memberIds },
		});
		return { success: true, data: { id: teamId } };
	} catch (error) {
		return fromError(error, "Failed to delete team");
	}
}

/** Adds a member of the organization to one of its teams. */
export async function handleAddTeamMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	teamId: string,
	userId: string,
): Promise<ApiResult<{ userId: string; added: boolean }>> {
	try {
		const team = await managedTeam(ctx, actor, orgId, teamId);
		if (isFailure(team)) return team;
		const added = await addTeamMember(ctx.controlPlane, teamId, userId);
		if (added) {
			await audit(ctx, actor, {
				action: "team_member_add",
				resourceType: "team",
				resourceId: teamId,
				details: { orgId, userId },
			});
		}
		return { success: true, data: { userId, added } };
	} catch (error) {
		return fromError(error, "Failed to add the team member");
	}
}

/** Takes someone out of a team. They stay in the organization. */
export async function handleRemoveTeamMember(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	teamId: string,
	userId: string,
): Promise<ApiResult<{ userId: string; removed: boolean }>> {
	try {
		const team = await managedTeam(ctx, actor, orgId, teamId);
		if (isFailure(team)) return team;
		const removed = await removeTeamMember(ctx.controlPlane, teamId, userId);
		if (removed) {
			await audit(ctx, actor, {
				action: "team_member_remove",
				resourceType: "team",
				resourceId: teamId,
				details: { orgId, userId },
			});
		}
		return { success: true, data: { userId, removed } };
	} catch (error) {
		return fromError(error, "Failed to remove the team member");
	}
}

/** A team of the organization a site belongs to, with the people in it. */
export interface SiteTeam {
	id: string;
	slug: string;
	name: string;
	members: Array<{ userId: string; name: string | null; email: string }>;
}

/**
 * The teams of an organization with their members' names and emails, for
 * features of its sites that pick a team, such as review approvals and
 * @mentions. People whose accounts are disabled are left out.
 */
export async function handleListSiteTeams(
	controlPlane: Kysely<ControlPlaneDatabase>,
	accounts: Kysely<Database>,
	orgId: string,
): Promise<ApiResult<{ items: SiteTeam[] }>> {
	try {
		const teams = await listOrgTeams(controlPlane, orgId);
		const ids = [...new Set(teams.flatMap((team) => team.memberIds))];
		const people = new Map<string, { name: string | null; email: string }>();
		for (const batch of chunked(ids, PEOPLE_BATCH)) {
			// oxlint-disable-next-line no-await-in-loop -- a few batches of members
			const rows = await accounts
				.selectFrom("users")
				.select(["id", "name", "email", "disabled"])
				.where("id", "in", batch)
				.execute();
			for (const row of rows) {
				if (row.disabled !== 1) people.set(row.id, { name: row.name, email: row.email });
			}
		}
		return {
			success: true,
			data: {
				items: teams.map((team) => ({
					id: team.id,
					slug: team.slug,
					name: team.name,
					members: team.memberIds.flatMap((userId) => {
						const person = people.get(userId);
						return person ? [{ userId, ...person }] : [];
					}),
				})),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to list teams");
	}
}

export interface RoleList {
	items: CustomRole[];
	/** Whether the viewer can create, change, give and delete the organization's roles. */
	canManage: boolean;
}

/** An organization's custom roles, for anyone in the organization and deployment Admins. */
export async function handleListRoles(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
): Promise<ApiResult<RoleList>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:read");
		if (denied) return denied;
		const canManage = (await checkOrgPermission(ctx, actor, orgId, "orgs:members")) === null;
		return {
			success: true,
			data: { items: await listOrgRoles(ctx.controlPlane, orgId), canManage },
		};
	} catch (error) {
		return fromError(error, "Failed to list roles");
	}
}

/** The role when it belongs to the organization, after checking that the actor manages its members. */
async function managedRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	roleId: string,
): Promise<CustomRole | Failure> {
	const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
	if (denied) return denied;
	const role = await getRole(ctx.controlPlane, roleId);
	if (!role || role.orgId !== orgId) return fail("NOT_FOUND", "Role not found");
	return role;
}

function isRoleFailure(value: CustomRole | Failure): value is Failure {
	return "success" in value;
}

function rolePermissions(role: Pick<CustomRole, "grants" | "media" | "settings">) {
	return { grants: role.grants, media: role.media, settings: role.settings };
}

export async function handleCreateRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: CustomRoleInput,
): Promise<ApiResult<CustomRole>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const role = await createRole(ctx.controlPlane, orgId, input);
		await audit(ctx, actor, {
			action: "custom_role_create",
			resourceType: "custom_role",
			resourceId: role.id,
			details: { orgId, name: role.name, slug: role.slug, ...rolePermissions(role) },
		});
		return { success: true, data: role };
	} catch (error) {
		return fromError(error, "Failed to create role");
	}
}

/** Replaces a role's name, slug, description and permissions. It applies on each holder's next request. */
export async function handleUpdateRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	roleId: string,
	input: CustomRoleInput,
): Promise<ApiResult<CustomRole>> {
	try {
		const role = await managedRole(ctx, actor, orgId, roleId);
		if (isRoleFailure(role)) return role;
		await updateRole(ctx.controlPlane, roleId, input);
		const updated = await getRole(ctx.controlPlane, roleId);
		if (!updated) return fail("NOT_FOUND", "Role not found");
		await audit(ctx, actor, {
			action: "custom_role_update",
			resourceType: "custom_role",
			resourceId: roleId,
			details: {
				orgId,
				from: { name: role.name, slug: role.slug, ...rolePermissions(role) },
				to: { name: updated.name, slug: updated.slug, ...rolePermissions(updated) },
			},
		});
		return { success: true, data: updated };
	} catch (error) {
		return fromError(error, "Failed to update role");
	}
}

/** Deletes a role. Its holders fall back to their built-in role on their next request. */
export async function handleDeleteRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	roleId: string,
): Promise<ApiResult<{ id: string }>> {
	try {
		const role = await managedRole(ctx, actor, orgId, roleId);
		if (isRoleFailure(role)) return role;
		await deleteRole(ctx.controlPlane, roleId);
		await audit(ctx, actor, {
			action: "custom_role_delete",
			resourceType: "custom_role",
			resourceId: roleId,
			details: { orgId, name: role.name, slug: role.slug, assignments: role.assignments },
		});
		return { success: true, data: { id: roleId } };
	} catch (error) {
		return fromError(error, "Failed to delete role");
	}
}

/** Gives a role to a member or a team, on one site or the whole organization. */
export async function handleAssignRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	roleId: string,
	target: RoleAssignmentTarget,
): Promise<ApiResult<{ assignment: CustomRole["assignments"][number]; created: boolean }>> {
	try {
		const role = await managedRole(ctx, actor, orgId, roleId);
		if (isRoleFailure(role)) return role;
		const result = await assignRole(ctx.controlPlane, roleId, target);
		if (result.created) {
			await audit(ctx, actor, {
				action: "custom_role_assign",
				resourceType: "custom_role",
				resourceId: roleId,
				details: { orgId, name: role.name, ...result.assignment },
			});
		}
		return { success: true, data: result };
	} catch (error) {
		return fromError(error, "Failed to give the role");
	}
}

/** Takes a role back from a member or a team. It applies on their next request. */
export async function handleUnassignRole(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	roleId: string,
	assignmentId: string,
): Promise<ApiResult<{ id: string; removed: boolean }>> {
	try {
		const role = await managedRole(ctx, actor, orgId, roleId);
		if (isRoleFailure(role)) return role;
		const removed = await unassignRole(ctx.controlPlane, roleId, assignmentId);
		if (removed) {
			await audit(ctx, actor, {
				action: "custom_role_unassign",
				resourceType: "custom_role",
				resourceId: roleId,
				details: { orgId, name: role.name, ...removed },
			});
		}
		return { success: true, data: { id: assignmentId, removed: removed !== null } };
	} catch (error) {
		return fromError(error, "Failed to take the role back");
	}
}

/** A collection of one or more of an organization's sites, for the role form. */
export interface OrgCollection {
	slug: string;
	label: string;
	/** The active sites that have the collection. */
	siteIds: string[];
}

/** The collections of an organization's active sites, by slug, for anyone who manages its members. */
export async function handleListOrgCollections(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
): Promise<ApiResult<{ items: OrgCollection[] }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const sites = (await listOrgSites(ctx.controlPlane, orgId)).filter(
			(site) => site.status === "active",
		);
		const bySlug = new Map<string, OrgCollection>();
		const perSite = await Promise.all(
			sites.map(async (site) => {
				try {
					const siteDb = await ctx.siteDatabase(site.id);
					if (!siteDb) return { siteId: site.id, rows: [] };
					const rows = await siteDb
						.selectFrom("_emdash_collections")
						.select(["slug", "label"])
						.orderBy("slug")
						.execute();
					return { siteId: site.id, rows };
				} catch (error) {
					console.error("[emdash:multisite] reading a site's collections failed:", error);
					return { siteId: site.id, rows: [] };
				}
			}),
		);
		for (const { siteId, rows } of perSite) {
			for (const row of rows) {
				const existing = bySlug.get(row.slug);
				if (existing) existing.siteIds.push(siteId);
				else bySlug.set(row.slug, { slug: row.slug, label: row.label, siteIds: [siteId] });
			}
		}
		return {
			success: true,
			data: {
				items: [...bySlug.values()].toSorted((a, b) => a.label.localeCompare(b.label)),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to list collections");
	}
}

/** A grant on one of an organization's resources, as the Access screen shows it. */
export interface AccessGrant {
	/** Such as `collection:{siteId}/posts`. */
	object: string;
	relation: string;
	/** `user:{id}`, or `team:{id}#member` for everyone in a team. */
	subject: string;
	siteId: string | null;
	createdBy: string | null;
	createdAt: string;
}

function toGrant(tuple: StoredTuple): AccessGrant {
	return {
		object: formatObject(tuple.object),
		relation: tuple.relation,
		subject: formatSubject(tuple.subject),
		siteId: tuple.siteId,
		createdBy: tuple.createdBy,
		createdAt: tuple.createdAt,
	};
}

/** A grant from the request, or the failure to return when it isn't one. */
function parseGrant(input: {
	object: string;
	relation: string;
	subject: string;
}): FgaTuple | Failure {
	const object = parseObject(input.object);
	if (!object) return fail("VALIDATION_ERROR", "Unknown resource", 400);
	const subject = parseSubject(input.subject);
	if (!subject) return fail("VALIDATION_ERROR", "Unknown person or team", 400);
	if (!hasRelation(object.type, input.relation)) {
		return fail("VALIDATION_ERROR", `A ${object.type} has no relation ${input.relation}`, 400);
	}
	return { object, relation: input.relation, subject };
}

function isGrantFailure(value: FgaTuple | Failure): value is Failure {
	return "success" in value;
}

/**
 * The failure to return for a grant when `multiSite.resourceAccess` is off.
 * Grants written then would take effect, unreviewed, the moment it's turned
 * on. Revoking only narrows access, so it works while it's off.
 */
export function resourceAccessOff(ctx: MultiSiteHandlerContext): Failure | null {
	if (ctx.deployment.multiSite?.resourceAccess === true) return null;
	return fail(
		"RESOURCE_ACCESS_OFF",
		"Resource access is turned off for this deployment (multiSite.resourceAccess). Turn it on before granting access.",
		409,
	);
}

const ENTRY_COLLECTION = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Null when an entry grant names an entry that exists, by its id. Grants are
 * checked against the entry's id, so a slug, which may later belong to
 * another entry, or an id that doesn't exist, is refused.
 */
async function checkEntryExists(
	ctx: MultiSiteHandlerContext,
	entry: FgaObject,
): Promise<Failure | null> {
	const [siteId, collection, entryId] = entry.id.split("/");
	if (!siteId || !collection || !entryId || !ENTRY_COLLECTION.test(collection)) {
		return fail("NOT_FOUND", "Entry not found");
	}
	const siteDb = await ctx.siteDatabase(siteId);
	if (!siteDb) return fail("NOT_FOUND", "The entry's site isn't active");
	const table = `ec_${collection}`;
	try {
		const byId = await sql<{ id: string }>`
			SELECT id FROM ${sql.table(table)} WHERE id = ${entryId} LIMIT 1
		`.execute(siteDb);
		if (byId.rows.length > 0) return null;
		const bySlug = await sql<{ id: string }>`
			SELECT id FROM ${sql.table(table)} WHERE slug = ${entryId} LIMIT 1
		`.execute(siteDb);
		if (bySlug.rows.length > 0) {
			return fail("VALIDATION_ERROR", "Use the entry's ID, not its slug", 400);
		}
	} catch {
		// No such collection table.
	}
	return fail("NOT_FOUND", "Entry not found");
}

/**
 * Null when the resource belongs to the organization and the subject may hold
 * a grant there: a member, one of its teams, or (for a parent) another of its
 * resources. Otherwise the failure to return. `writeTuple` checks the
 * subject's organization again.
 */
async function checkGrantScope(
	ctx: MultiSiteHandlerContext,
	orgId: string,
	tuple: FgaTuple,
): Promise<Failure | null> {
	const scope = await objectScope(ctx.controlPlane, tuple.object);
	if (!scope || scope.orgId !== orgId) return fail("NOT_FOUND", "Resource not found");
	const { subject } = tuple;
	if (subject.type === "user") {
		if ((await orgRoleFor(ctx.controlPlane, orgId, subject.id)) === null) {
			return fail("NOT_A_MEMBER", "Only members of the organization can be given access", 400);
		}
		return null;
	}
	const subjectScope = await objectScope(ctx.controlPlane, {
		type: subject.type,
		id: subject.id,
	});
	if (!subjectScope || subjectScope.orgId !== orgId) {
		return fail("VALIDATION_ERROR", "The organization has no such team or resource", 400);
	}
	return null;
}

function grantKey(grant: { object: string; relation: string; subject: string }): string {
	return `${grant.object}#${grant.relation}@${grant.subject}`;
}

/**
 * Records a refused grant or revoke, so attempts show in the audit log. The
 * access route also calls it for a stale session or a token without the
 * `multisite:access` scope.
 */
export async function auditAccessRefused(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	action: "fga_tuple_write" | "fga_tuple_delete",
	input: { object: string; relation: string; subject: string },
	reason: string,
): Promise<void> {
	await auditRefused(ctx, actor, orgId, action, input, {
		success: false,
		error: { code: reason, message: reason },
	});
}

/**
 * Null when the actor may change the organization's resource access,
 * otherwise the failure, which is audited as the grant and revoke handlers
 * audit it. The access route checks this before any refusal of its own, so
 * only people who manage the organization's members leave other entries.
 */
export async function checkAccessChange(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	action: "fga_tuple_write" | "fga_tuple_delete",
	input: { object: string; relation: string; subject: string },
): Promise<Failure | null> {
	let failure: Failure | null;
	try {
		failure = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
	} catch (error) {
		failure = fromError(error, "Failed to check access");
	}
	if (failure) await auditRefused(ctx, actor, orgId, action, input, failure);
	return failure;
}

/** Records a refused grant or revoke, so attempts show in the audit log. */
async function auditRefused(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	action: "fga_tuple_write" | "fga_tuple_delete",
	input: { object: string; relation: string; subject: string },
	failure: Failure,
): Promise<void> {
	await audit(
		ctx,
		actor,
		{
			action,
			resourceType: "fga_tuple",
			resourceId: grantKey(input).slice(0, 900),
			details: {
				orgId,
				object: input.object,
				relation: input.relation,
				subject: input.subject,
				reason: failure.error.code,
			},
		},
		"failure",
	);
}

/**
 * Writes one audit entry for each grant removed with a member or a team, in
 * the transaction that removes them.
 */
async function auditRemovedGrants(
	trx: Transaction<ControlPlaneDatabase>,
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	grants: StoredTuple[],
	source: "member_removed" | "team_deleted",
): Promise<void> {
	for (const removed of grants) {
		const grant = toGrant(removed);
		// oxlint-disable-next-line no-await-in-loop -- one audit entry per grant, in order
		await auditIn(trx, ctx, actor, {
			action: "fga_tuple_delete",
			resourceType: "fga_tuple",
			resourceId: grantKey(grant),
			details: {
				orgId,
				object: grant.object,
				relation: grant.relation,
				subject: grant.subject,
				grantedBy: grant.createdBy,
				grantedAt: grant.createdAt,
				source,
			},
		});
	}
}

/** The audit log on the control plane's transaction: tuples and accounts share one database. */
function auditIn(
	trx: Transaction<ControlPlaneDatabase>,
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	entry: Omit<CreateAuditLogInput, "actorId" | "actorIp" | "status">,
): Promise<unknown> {
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the control plane and its accounts are one database
	const accounts = trx as unknown as Kysely<Database>;
	return new AuditRepository(accounts).log({
		...entry,
		actorId: actor.id,
		actorIp: ctx.actorIp ?? undefined,
		status: "success",
	});
}

/** An organization's grants, newest first and paged, optionally on one site or inside one resource. */
export async function handleListAccess(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	query: { siteId?: string; object?: string; cursor?: string; limit?: number },
): Promise<ApiResult<{ items: AccessGrant[]; nextCursor?: string }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const within = query.object ? parseObject(query.object) : undefined;
		if (within === null) return fail("VALIDATION_ERROR", "Unknown resource", 400);
		const page = await readTuples(
			ctx.controlPlane,
			{ orgId, ...(query.siteId ? { siteId: query.siteId } : {}), ...(within ? { within } : {}) },
			{ limit: query.limit, cursor: query.cursor },
		);
		return {
			success: true,
			data: {
				items: page.items.map(toGrant),
				...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
			},
		};
	} catch (error) {
		return fromError(error, "Failed to list access");
	}
}

/**
 * Gives a member or a team a relation on one of the organization's
 * resources. The grant and its audit entry are written in one transaction, so
 * a grant that can't be audited isn't stored. A grant that already exists is
 * reported with `created: false` and isn't audited again. Refused attempts
 * are audited as failures.
 */
export async function handleGrantAccess(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { object: string; relation: string; subject: string },
): Promise<ApiResult<{ grant: AccessGrant; created: boolean }>> {
	try {
		const refusedEarly =
			(await checkOrgPermission(ctx, actor, orgId, "orgs:members")) ?? resourceAccessOff(ctx);
		if (refusedEarly) {
			await auditRefused(ctx, actor, orgId, "fga_tuple_write", input, refusedEarly);
			return refusedEarly;
		}
		const tuple = parseGrant(input);
		if (isGrantFailure(tuple)) {
			await auditRefused(ctx, actor, orgId, "fga_tuple_write", input, tuple);
			return tuple;
		}
		const refused =
			(await checkGrantScope(ctx, orgId, tuple)) ??
			(tuple.object.type === "entry" ? await checkEntryExists(ctx, tuple.object) : null);
		if (refused) {
			await auditRefused(ctx, actor, orgId, "fga_tuple_write", input, refused);
			return refused;
		}
		let result: { tuple: StoredTuple; created: boolean };
		try {
			result = await ctx.controlPlane.transaction().execute(async (trx) => {
				const written = await writeTuple(trx, tuple, actor.id);
				if (written.created) {
					const grant = toGrant(written.tuple);
					await auditIn(trx, ctx, actor, {
						action: "fga_tuple_write",
						resourceType: "fga_tuple",
						resourceId: grantKey(grant),
						details: {
							orgId,
							object: grant.object,
							relation: grant.relation,
							subject: grant.subject,
						},
					});
				}
				return written;
			});
		} catch (error) {
			if (error instanceof MultiSiteError) {
				const failure = fromError(error, "Failed to grant access");
				await auditRefused(ctx, actor, orgId, "fga_tuple_write", input, failure);
				return failure;
			}
			throw error;
		}
		return { success: true, data: { grant: toGrant(result.tuple), created: result.created } };
	} catch (error) {
		const failure = fromError(error, "Failed to grant access");
		await auditRefused(ctx, actor, orgId, "fga_tuple_write", input, failure);
		return failure;
	}
}

/**
 * Takes a grant back. It applies on the person's next request. The removal
 * and its audit entry are written in one transaction. It works while
 * `multiSite.resourceAccess` is off, so a bad grant can be removed before
 * access is turned back on. Refused attempts are audited as failures.
 */
export async function handleRevokeAccess(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { object: string; relation: string; subject: string },
): Promise<ApiResult<{ removed: boolean }>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) {
			await auditRefused(ctx, actor, orgId, "fga_tuple_delete", input, denied);
			return denied;
		}
		const tuple = parseGrant(input);
		if (isGrantFailure(tuple)) {
			await auditRefused(ctx, actor, orgId, "fga_tuple_delete", input, tuple);
			return tuple;
		}
		const scope = await objectScope(ctx.controlPlane, tuple.object);
		if (!scope || scope.orgId !== orgId) {
			const failure = fail("NOT_FOUND", "Resource not found");
			await auditRefused(ctx, actor, orgId, "fga_tuple_delete", input, failure);
			return failure;
		}
		const removed = await ctx.controlPlane.transaction().execute(async (trx) => {
			const deleted = await deleteTuple(trx, tuple);
			if (deleted) {
				const grant = toGrant(deleted);
				await auditIn(trx, ctx, actor, {
					action: "fga_tuple_delete",
					resourceType: "fga_tuple",
					resourceId: grantKey(grant),
					details: {
						orgId,
						object: grant.object,
						relation: grant.relation,
						subject: grant.subject,
						grantedBy: grant.createdBy,
						grantedAt: grant.createdAt,
					},
				});
			}
			return deleted;
		});
		return { success: true, data: { removed: removed !== null } };
	} catch (error) {
		const failure = fromError(error, "Failed to revoke access");
		await auditRefused(ctx, actor, orgId, "fga_tuple_delete", input, failure);
		return failure;
	}
}

/** Whether a person has a relation on one of the organization's resources, and why. */
export async function handleCheckAccess(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
	input: { userId: string; relation: string; object: string },
): Promise<ApiResult<CheckResult>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const object = parseObject(input.object);
		if (!object) return fail("VALIDATION_ERROR", "Unknown resource", 400);
		if (!hasRelation(object.type, input.relation)) {
			return fail("VALIDATION_ERROR", `A ${object.type} has no relation ${input.relation}`, 400);
		}
		const scope = await objectScope(ctx.controlPlane, object);
		if (!scope || scope.orgId !== orgId) return fail("NOT_FOUND", "Resource not found");
		const result = await createFgaEvaluator(ctx.controlPlane).explain(
			input.userId,
			input.relation,
			object,
		);
		return { success: true, data: result };
	} catch (error) {
		return fromError(error, "Failed to check access");
	}
}

/**
 * What the organization's custom-role assignments would map to as resource
 * access relations, and the gaps. Report only: it writes nothing, and custom
 * roles stay in force. Grants copied from a role would outlive changes to the
 * role, so they are never stored.
 */
export async function handleImportCustomRoles(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	orgId: string,
): Promise<ApiResult<RoleMappingReport>> {
	try {
		const denied = await checkOrgPermission(ctx, actor, orgId, "orgs:members");
		if (denied) return denied;
		const report = await mapCustomRolesToAccess(ctx.controlPlane, orgId, {
			collectionsOf: async (siteId) => {
				const siteDb = await ctx.siteDatabase(siteId);
				if (!siteDb) return [];
				const rows = await siteDb.selectFrom("_emdash_collections").select("slug").execute();
				return rows.map((row) => row.slug);
			},
		});
		return { success: true, data: report };
	} catch (error) {
		return fromError(error, "Failed to map custom roles to access");
	}
}
