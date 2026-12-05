/**
 * The internal plugin store on a multi-site deployment.
 *
 * The deployment admin sets the read-only GitHub token, chooses the
 * repositories the store reads, and approves which plugins are listed. A site's
 * admins install and remove approved plugins on their own site; the
 * deployment admin can do that on every site.
 */

import { hasPermission, Role } from "@emdash-cms/auth";

import type { ParsedEncryptionKey } from "../../config/secrets.js";
import { AuditRepository, type AuditAction } from "../../database/repositories/audit.js";
import { findControlPlaneUser, siteRoleFor } from "../../multisite/identity.js";
import { getSite, listOrganizations, listOrgSites } from "../../multisite/repository.js";
import {
	createGitHubReleasesClient,
	GitHubError,
	type GitHubReleasesClient,
	isValidRepo,
} from "../../plugin-store/github.js";
import {
	addRepo,
	type CatalogCheck,
	checkCatalog,
	downloadListedBundle,
	getLastCheck,
	getListing,
	getTokenStatus,
	isCheckStale,
	listListings,
	listRepos,
	readToken,
	removeRepo,
	removeToken,
	saveToken,
	setApproval,
	StoreBundleError,
	type StoreListing,
	type TokenStatus,
} from "../../plugin-store/store.js";
import {
	disableRuntimePlugin,
	enableRuntimePlugin,
	type PluginLifecycleRuntime,
} from "../../plugins/lifecycle.js";
import { extractBundle, MarketplaceError, type PluginBundle } from "../../plugins/marketplace.js";
import { PluginSettingEncryptionError } from "../../plugins/settings.js";
import { PluginStateRepository } from "../../plugins/state.js";
import { syncDeclaredStorageIndexes } from "../../plugins/storage-indexes.js";
import type { ApiResult } from "../types.js";
import { deleteBundleFromR2, storeBundleInR2 } from "./marketplace.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";
import { isNewerVersion } from "./update-check.js";

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(code: string, message: string, status?: number): Failure {
	return { success: false, error: { code, message }, ...(status ? { status } : {}) };
}

/** A plugin built into this deployment's CMS, so it's present on every site. */
export interface BuiltInPlugin {
	id: string;
	version: string;
}

export interface PluginStoreDeps {
	ctx: MultiSiteHandlerContext;
	builtIn: BuiltInPlugin[];
	/** Runs `fn` with an active site's runtime, or resolves null when the site isn't active. */
	withSite: <T>(
		siteId: string,
		fn: (runtime: PluginLifecycleRuntime) => Promise<T>,
	) => Promise<T | null>;
	github?: (token: string) => GitHubReleasesClient;
	keys?: ParsedEncryptionKey[] | null;
	now?: () => Date;
}

export interface SitePluginStatus {
	/** Whether the plugin runs on the site. */
	installed: boolean;
	installedVersion: string | null;
}

export interface StoreItem extends StoreListing {
	/** "built-in" when the plugin is in this CMS build; "not-in-build" when sites install its release bundle in their sandbox. */
	availability: "built-in" | "not-in-build";
	builtInVersion: string | null;
	/** The latest release is newer than the version in the build, which only a CMS release can install. */
	updateNeedsCmsRelease: boolean;
}

export interface SiteStoreItem extends StoreItem, SitePluginStatus {}

export interface SiteStoreResponse {
	site: { id: string; name: string };
	/** Whether the viewer is the deployment admin, who manages the store itself. */
	canManageStore: boolean;
	items: SiteStoreItem[];
	lastCheck: CatalogCheck | null;
	tokenConfigured: boolean;
}

export interface StoreSite {
	id: string;
	name: string;
	orgName: string;
	status: "active" | "disabled";
	/** Status per listed plugin ID; empty when the site's database can't be read. */
	plugins: Record<string, SitePluginStatus>;
}

export interface StoreOverviewResponse {
	token: TokenStatus & { updatedByName: string | null };
	repos: Array<{ repo: string; addedAt: string }>;
	items: StoreItem[];
	sites: StoreSite[];
	lastCheck: CatalogCheck | null;
}

const now = (deps: PluginStoreDeps) => deps.now?.() ?? new Date();

async function isDeploymentAdmin(deps: PluginStoreDeps, actor: MultiSiteActor): Promise<boolean> {
	const user = await findControlPlaneUser(deps.ctx.accounts, actor.id);
	return !!user && !user.disabled && hasPermission({ role: user.role }, "sites:manage");
}

async function requireDeploymentAdmin(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
): Promise<Failure | null> {
	return (await isDeploymentAdmin(deps, actor))
		? null
		: fail("FORBIDDEN", "Only the deployment admin can manage the plugin store", 403);
}

/** Null when `actor` may manage plugins on the site, otherwise the failure to return. */
async function requireSiteAdmin(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	siteId: string,
): Promise<{ denied: Failure } | { site: { id: string; name: string; status: string } }> {
	const site = await getSite(deps.ctx.controlPlane, siteId);
	const user = await findControlPlaneUser(deps.ctx.accounts, actor.id);
	const role = site && user ? await siteRoleFor(deps.ctx.controlPlane, user, siteId) : null;
	if (!site || role === null) return { denied: fail("NOT_FOUND", "Site not found", 404) };
	if (role < Role.ADMIN || !hasPermission({ role }, "plugins:manage")) {
		return { denied: fail("FORBIDDEN", "Only a site's admins can manage its plugins", 403) };
	}
	return { site };
}

async function audit(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	action: AuditAction,
	resourceId: string,
	details: Record<string, unknown>,
): Promise<void> {
	try {
		await new AuditRepository(deps.ctx.accounts).log({
			action,
			resourceType: "plugin_store",
			resourceId,
			details,
			actorId: actor.id,
			actorIp: deps.ctx.actorIp ?? undefined,
			status: "success",
		});
	} catch (error) {
		console.error("[emdash:plugin-store] writing the audit log failed:", error);
	}
}

function toItem(listing: StoreListing, builtIn: BuiltInPlugin[]): StoreItem {
	const plugin = builtIn.find((candidate) => candidate.id === listing.slug);
	return {
		...listing,
		availability: plugin ? "built-in" : "not-in-build",
		builtInVersion: plugin?.version ?? null,
		updateNeedsCmsRelease:
			!!plugin && !!listing.latestVersion && isNewerVersion(listing.latestVersion, plugin.version),
	};
}

async function client(deps: PluginStoreDeps): Promise<GitHubReleasesClient | null> {
	const token = await readToken(deps.ctx.controlPlane, deps.keys);
	if (!token) return null;
	return (deps.github ?? ((value) => createGitHubReleasesClient({ token: value })))(token);
}

/** Checks GitHub when the last check is older than the stale window. Never fails the page. */
async function refreshIfStale(deps: PluginStoreDeps): Promise<CatalogCheck | null> {
	const last = await getLastCheck(deps.ctx.controlPlane);
	if (!isCheckStale(last, now(deps))) return last;
	try {
		const github = await client(deps);
		if (!github) return last;
		return await checkCatalog(deps.ctx.controlPlane, github, now(deps), {
			keepsApproval: (slug) => deps.builtIn.some((plugin) => plugin.id === slug),
		});
	} catch (error) {
		console.error("[emdash:plugin-store] checking for releases failed:", error);
		return last;
	}
}

async function siteStatuses(
	deps: PluginStoreDeps,
	siteId: string,
	slugs: string[],
): Promise<Record<string, SitePluginStatus> | null> {
	const db = await deps.ctx.siteDatabase(siteId);
	if (!db) return null;
	const states = new Map(
		(await new PluginStateRepository(db).getAll()).map((state) => [state.pluginId, state]),
	);
	const statuses: Record<string, SitePluginStatus> = {};
	for (const slug of slugs) {
		const plugin = deps.builtIn.find((candidate) => candidate.id === slug);
		const state = states.get(slug);
		if (plugin) {
			const installed = (state?.status ?? "active") === "active";
			statuses[slug] = { installed, installedVersion: installed ? plugin.version : null };
		} else {
			const installed = state?.status === "active";
			statuses[slug] = { installed, installedVersion: installed ? state.version : null };
		}
	}
	return statuses;
}

// ── A site's store ──────────────────────────────────────────────

export async function handleSiteStore(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	siteId: string,
): Promise<ApiResult<SiteStoreResponse>> {
	const access = await requireSiteAdmin(deps, actor, siteId);
	if ("denied" in access) return access.denied;
	try {
		const lastCheck = await refreshIfStale(deps);
		const all = await listListings(deps.ctx.controlPlane);
		const statuses =
			(await siteStatuses(
				deps,
				siteId,
				all.map((l) => l.slug),
			)) ?? {};
		// A store-installed plugin whose new release awaits approval stays listed, so it can be removed.
		const listings = all.filter(
			(listing) =>
				listing.approved ||
				(statuses[listing.slug]?.installed &&
					!deps.builtIn.some((plugin) => plugin.id === listing.slug)),
		);
		return {
			success: true,
			data: {
				site: { id: access.site.id, name: access.site.name },
				canManageStore: await isDeploymentAdmin(deps, actor),
				items: listings.map((listing) => ({
					...toItem(listing, deps.builtIn),
					...(statuses[listing.slug] ?? { installed: false, installedVersion: null }),
				})),
				lastCheck,
				tokenConfigured: (await getTokenStatus(deps.ctx.controlPlane)).configured,
			},
		};
	} catch (error) {
		console.error("[emdash:plugin-store] reading the store failed:", error);
		return fail("PLUGIN_STORE_ERROR", "Failed to read the plugin store", 500);
	}
}

async function changeSitePlugin(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	siteId: string,
	slug: string,
	install: boolean,
): Promise<ApiResult<SitePluginStatus>> {
	const access = await requireSiteAdmin(deps, actor, siteId);
	if ("denied" in access) return access.denied;
	const listing = await getListing(deps.ctx.controlPlane, slug);
	if (!listing || (install && !listing.approved)) {
		return fail("NOT_FOUND", "This plugin isn't listed in the store", 404);
	}
	const plugin = deps.builtIn.find((candidate) => candidate.id === slug);
	if (!plugin) {
		const result = install
			? await installFromStore(deps, siteId, listing)
			: await deps.withSite(siteId, (runtime) => removeStorePlugin(runtime, slug));
		if (result === null) return fail("SITE_UNAVAILABLE", "This site isn't active", 409);
		if (!result.success) return result;
		await audit(deps, actor, install ? "plugin_store_install" : "plugin_store_remove", slug, {
			siteId,
			siteName: access.site.name,
			version: result.data.version,
			repo: listing.repo,
		});
		return {
			success: true,
			data: { installed: install, installedVersion: install ? result.data.version : null },
		};
	}
	const result = await deps.withSite(siteId, (runtime) =>
		install ? enableRuntimePlugin(runtime, slug) : disableRuntimePlugin(runtime, slug),
	);
	if (result === null) return fail("SITE_UNAVAILABLE", "This site isn't active", 409);
	if (!result.success) return result;
	await audit(deps, actor, install ? "plugin_store_install" : "plugin_store_remove", slug, {
		siteId,
		siteName: access.site.name,
		version: plugin.version,
		repo: listing.repo,
	});
	return {
		success: true,
		data: { installed: install, installedVersion: install ? plugin.version : null },
	};
}

type StoreChange = ApiResult<{ version: string }>;

/**
 * Installs a plugin that isn't in the CMS build: the approved release's bundle
 * goes into the site's own storage and runs in that site's sandbox.
 */
async function installFromStore(
	deps: PluginStoreDeps,
	siteId: string,
	listing: StoreListing,
): Promise<StoreChange | null> {
	if (listing.error) return fail("RELEASE_UNREADABLE", listing.error, 409);
	const github = await client(deps);
	if (!github) {
		return fail("TOKEN_MISSING", "The plugin store has no GitHub token to download with", 409);
	}
	let bundle: PluginBundle;
	let version: string;
	try {
		const download = await downloadListedBundle(deps.ctx.controlPlane, github, listing.slug);
		version = download.version;
		bundle = await extractBundle(download.bytes);
	} catch (error) {
		if (error instanceof StoreBundleError) return fail(error.code, error.message, 409);
		if (error instanceof GitHubError) return fail(error.code, error.message, 502);
		if (error instanceof MarketplaceError) {
			return fail("INVALID_BUNDLE", "The plugin bundle isn't a valid sandboxed plugin", 409);
		}
		throw error;
	}
	if (bundle.manifest.id !== listing.slug || bundle.manifest.version !== version) {
		return fail("MANIFEST_MISMATCH", "The plugin bundle doesn't match its release", 409);
	}
	if (bundle.adminCode || bundle.manifest.admin.entry) {
		return fail(
			"NEEDS_CMS_RELEASE",
			"This plugin has its own admin code, so it can only arrive with a CMS release.",
			409,
		);
	}
	return deps.withSite(siteId, (runtime) => installStoreBundle(runtime, listing, bundle));
}

async function installStoreBundle(
	runtime: PluginLifecycleRuntime,
	listing: StoreListing,
	bundle: PluginBundle,
): Promise<StoreChange> {
	const { storage } = runtime;
	if (!storage || !runtime.syncStorePlugins) {
		return fail("STORAGE_NOT_CONFIGURED", "This site has no storage for plugin bundles", 409);
	}
	const pluginId = bundle.manifest.id;
	const { version } = bundle.manifest;
	const stateRepo = new PluginStateRepository(runtime.db);
	const existing = await stateRepo.get(pluginId);
	if (existing && existing.source !== "store") {
		return fail(
			"PLUGIN_ID_CONFLICT",
			`A ${existing.source} plugin with the ID "${pluginId}" is already installed on this site`,
			409,
		);
	}
	await storeBundleInR2(storage, pluginId, version, bundle, "store");
	await stateRepo.upsert(pluginId, version, existing?.status ?? "inactive", {
		source: "store",
		displayName: listing.name,
		description: listing.description ?? undefined,
	});
	await syncDeclaredStorageIndexes(runtime.db, [bundle.manifest]);
	const enabled = await enableRuntimePlugin(runtime, pluginId);
	if (!enabled.success) return enabled;
	if (existing && existing.version !== version) {
		try {
			await deleteBundleFromR2(storage, pluginId, existing.version, "store");
		} catch (error) {
			console.error("[emdash:plugin-store] removing the previous bundle failed:", error);
		}
	}
	return { success: true, data: { version } };
}

/** Stops a store-installed plugin. Its bundle, settings and data stay on the site. */
async function removeStorePlugin(
	runtime: PluginLifecycleRuntime,
	pluginId: string,
): Promise<StoreChange> {
	const state = await new PluginStateRepository(runtime.db).get(pluginId);
	if (!state || state.source !== "store") {
		return fail("NOT_FOUND", "This plugin isn't installed on this site", 404);
	}
	const result = await disableRuntimePlugin(runtime, pluginId);
	if (!result.success) return result;
	return { success: true, data: { version: state.version } };
}

export function handleStoreInstall(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	siteId: string,
	slug: string,
): Promise<ApiResult<SitePluginStatus>> {
	return changeSitePlugin(deps, actor, siteId, slug, true);
}

/** Stops the plugin on the site. Its stored data stays, so installing it again picks up where it was. */
export function handleStoreRemove(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	siteId: string,
	slug: string,
): Promise<ApiResult<SitePluginStatus>> {
	return changeSitePlugin(deps, actor, siteId, slug, false);
}

/** Checks GitHub for new releases now. Any site admin can ask; only the server reads GitHub. */
export async function handleStoreCheck(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	siteId: string | null,
): Promise<ApiResult<CatalogCheck>> {
	if (siteId) {
		const access = await requireSiteAdmin(deps, actor, siteId);
		if ("denied" in access) return access.denied;
	} else {
		const denied = await requireDeploymentAdmin(deps, actor);
		if (denied) return denied;
	}
	try {
		const github = await client(deps);
		if (!github) return fail("TOKEN_NOT_SET", "The plugin store has no GitHub token yet", 409);
		return {
			success: true,
			data: await checkCatalog(deps.ctx.controlPlane, github, now(deps), {
				keepsApproval: (slug) => deps.builtIn.some((plugin) => plugin.id === slug),
			}),
		};
	} catch (error) {
		if (error instanceof PluginSettingEncryptionError) {
			return fail(
				"TOKEN_UNREADABLE",
				"The stored GitHub token can't be decrypted. Set it again.",
				409,
			);
		}
		console.error("[emdash:plugin-store] checking for releases failed:", error);
		return fail("PLUGIN_STORE_ERROR", "Failed to check for new releases", 500);
	}
}

// ── The deployment admin's store ────────────────────────────────

export async function handleStoreOverview(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
): Promise<ApiResult<StoreOverviewResponse>> {
	const denied = await requireDeploymentAdmin(deps, actor);
	if (denied) return denied;
	try {
		const lastCheck = await refreshIfStale(deps);
		const listings = await listListings(deps.ctx.controlPlane);
		const slugs = listings.map((listing) => listing.slug);
		const orgs = await listOrganizations(deps.ctx.controlPlane, actor.id, { all: true });
		const perOrg = await Promise.all(
			orgs.map(async (org) =>
				(await listOrgSites(deps.ctx.controlPlane, org.id)).map((site) => ({ site, org })),
			),
		);
		const sites = await Promise.all(
			perOrg.flat().map(async ({ site, org }): Promise<StoreSite> => {
				let plugins: Record<string, SitePluginStatus> = {};
				if (site.status === "active") {
					try {
						plugins = (await siteStatuses(deps, site.id, slugs)) ?? {};
					} catch (error) {
						console.error(`[emdash:plugin-store] reading site ${site.id} failed:`, error);
					}
				}
				return { id: site.id, name: site.name, orgName: org.name, status: site.status, plugins };
			}),
		);
		const token = await getTokenStatus(deps.ctx.controlPlane);
		let updatedByName: string | null = null;
		if (token.updatedBy) {
			const user = await findControlPlaneUser(deps.ctx.accounts, token.updatedBy);
			updatedByName = user ? user.name || user.email : null;
		}
		return {
			success: true,
			data: {
				token: { ...token, updatedByName },
				repos: (await listRepos(deps.ctx.controlPlane)).map(({ repo, addedAt }) => ({
					repo,
					addedAt,
				})),
				items: listings.map((listing) => toItem(listing, deps.builtIn)),
				sites: sites.toSorted(
					(a, b) => a.orgName.localeCompare(b.orgName) || a.name.localeCompare(b.name),
				),
				lastCheck,
			},
		};
	} catch (error) {
		console.error("[emdash:plugin-store] reading the store failed:", error);
		return fail("PLUGIN_STORE_ERROR", "Failed to read the plugin store", 500);
	}
}

const MAX_TOKEN_LENGTH = 512;
const TOKEN_PATTERN = /^[A-Za-z0-9_]+$/;

/** Saves the token encrypted. The response says only that a token is set; the token never comes back. */
export async function handleStoreSetToken(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	token: string,
): Promise<ApiResult<TokenStatus>> {
	const denied = await requireDeploymentAdmin(deps, actor);
	if (denied) return denied;
	const value = token.trim();
	if (!value || value.length > MAX_TOKEN_LENGTH || !TOKEN_PATTERN.test(value)) {
		return fail("VALIDATION_ERROR", "That doesn't look like a GitHub token", 400);
	}
	try {
		await saveToken(deps.ctx.controlPlane, value, actor.id, now(deps), deps.keys);
	} catch (error) {
		if (error instanceof PluginSettingEncryptionError) {
			return fail(
				"ENCRYPTION_KEY_MISSING",
				"Set EMDASH_ENCRYPTION_KEY on the deployment before saving the token",
				409,
			);
		}
		console.error("[emdash:plugin-store] saving the token failed:", error);
		return fail("PLUGIN_STORE_ERROR", "Failed to save the token", 500);
	}
	await audit(deps, actor, "plugin_store_token_set", "github_token", {});
	return { success: true, data: await getTokenStatus(deps.ctx.controlPlane) };
}

export async function handleStoreRemoveToken(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
): Promise<ApiResult<TokenStatus>> {
	const denied = await requireDeploymentAdmin(deps, actor);
	if (denied) return denied;
	if (await removeToken(deps.ctx.controlPlane)) {
		await audit(deps, actor, "plugin_store_token_remove", "github_token", {});
	}
	return { success: true, data: await getTokenStatus(deps.ctx.controlPlane) };
}

export async function handleStoreAddRepo(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	repo: string,
): Promise<ApiResult<{ repo: string }>> {
	const denied = await requireDeploymentAdmin(deps, actor);
	if (denied) return denied;
	const value = repo.trim();
	if (!isValidRepo(value)) {
		return fail("VALIDATION_ERROR", "Enter the repository as owner/name", 400);
	}
	if (await addRepo(deps.ctx.controlPlane, value, actor.id, now(deps))) {
		await audit(deps, actor, "plugin_store_repo_add", value, {});
	}
	return { success: true, data: { repo: value } };
}

/** Removes the repository and its listings. Sites keep plugins already installed from it. */
export async function handleStoreRemoveRepo(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	repo: string,
): Promise<ApiResult<{ repo: string }>> {
	const denied = await requireDeploymentAdmin(deps, actor);
	if (denied) return denied;
	if (!(await removeRepo(deps.ctx.controlPlane, repo))) {
		return fail("NOT_FOUND", "Repository not found", 404);
	}
	await audit(deps, actor, "plugin_store_repo_remove", repo, {});
	return { success: true, data: { repo } };
}

export async function handleStoreSetApproval(
	deps: PluginStoreDeps,
	actor: MultiSiteActor,
	slug: string,
	approved: boolean,
): Promise<ApiResult<StoreItem>> {
	const denied = await requireDeploymentAdmin(deps, actor);
	if (denied) return denied;
	const listing = await getListing(deps.ctx.controlPlane, slug);
	if (!listing) return fail("NOT_FOUND", "Plugin not found", 404);
	if (approved && listing.error) {
		return fail("VALIDATION_ERROR", "This plugin's latest release couldn't be read", 400);
	}
	await setApproval(deps.ctx.controlPlane, slug, approved, actor.id, now(deps));
	await audit(
		deps,
		actor,
		approved ? "plugin_store_listing_approve" : "plugin_store_listing_unapprove",
		slug,
		{ repo: listing.repo, version: listing.latestVersion },
	);
	const updated = await getListing(deps.ctx.controlPlane, slug);
	return { success: true, data: toItem(updated ?? listing, deps.builtIn) };
}
