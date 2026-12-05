/**
 * The internal plugin store on a multi-site deployment: the approved plugins a
 * site can install, and the store's own settings for the deployment admin.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

const BASE = `${API_BASE}/multisite/plugin-store`;

export interface CatalogCheck {
	at: string;
	errors: Array<{ repo: string; code: string; message: string }>;
}

export interface StoreItem {
	slug: string;
	repo: string;
	name: string;
	description: string | null;
	latestVersion: string | null;
	tag: string | null;
	releaseUrl: string | null;
	releaseNotes: string | null;
	publishedAt: string | null;
	capabilities: string[];
	/** The routes the release declares; `public` ones answer without signing in. */
	routes: Array<{ name: string; public: boolean }>;
	/** The Portable Text blocks the release declares. */
	blocks: Array<{ type: string; label: string }>;
	error: string | null;
	approved: boolean;
	approvedAt: string | null;
	checkedAt: string | null;
	availability: "built-in" | "not-in-build";
	builtInVersion: string | null;
	updateNeedsCmsRelease: boolean;
}

export interface SitePluginStatus {
	installed: boolean;
	installedVersion: string | null;
}

export interface SiteStoreItem extends StoreItem, SitePluginStatus {}

export interface SiteStore {
	site: { id: string; name: string };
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
	plugins: Record<string, SitePluginStatus>;
}

export interface StoreOverview {
	token: {
		configured: boolean;
		updatedAt: string | null;
		updatedBy: string | null;
		updatedByName: string | null;
	};
	repos: Array<{ repo: string; addedAt: string }>;
	items: StoreItem[];
	sites: StoreSite[];
	lastCheck: CatalogCheck | null;
}

function json(method: string, body?: unknown): RequestInit {
	return {
		method,
		headers: body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	};
}

function sitePath(siteId: string, slug?: string): string {
	const site = `${BASE}/sites/${encodeURIComponent(siteId)}`;
	return slug ? `${site}/${encodeURIComponent(slug)}` : site;
}

export async function fetchSiteStore(siteId: string): Promise<SiteStore> {
	const response = await apiFetch(sitePath(siteId));
	return parseApiResponse(response, i18n._(msg`Failed to load the plugin store`));
}

export async function installStorePlugin(siteId: string, slug: string): Promise<SitePluginStatus> {
	const response = await apiFetch(sitePath(siteId, slug), json("POST"));
	return parseApiResponse(response, i18n._(msg`Failed to install the plugin`));
}

export async function removeStorePlugin(siteId: string, slug: string): Promise<SitePluginStatus> {
	const response = await apiFetch(sitePath(siteId, slug), json("DELETE"));
	return parseApiResponse(response, i18n._(msg`Failed to remove the plugin`));
}

export async function checkStoreReleases(siteId?: string): Promise<CatalogCheck> {
	const response = await apiFetch(`${BASE}/check`, json("POST", siteId ? { siteId } : {}));
	return parseApiResponse(response, i18n._(msg`Failed to check for updates`));
}

export async function fetchStoreOverview(): Promise<StoreOverview> {
	const response = await apiFetch(BASE);
	return parseApiResponse(response, i18n._(msg`Failed to load the plugin store`));
}

export async function saveStoreToken(token: string): Promise<void> {
	const response = await apiFetch(`${BASE}/token`, json("PUT", { token }));
	await parseApiResponse(response, i18n._(msg`Failed to save the token`));
}

export async function removeStoreToken(): Promise<void> {
	const response = await apiFetch(`${BASE}/token`, json("DELETE"));
	await parseApiResponse(response, i18n._(msg`Failed to remove the token`));
}

export async function addStoreRepo(repo: string): Promise<void> {
	const response = await apiFetch(`${BASE}/repos`, json("POST", { repo }));
	await parseApiResponse(response, i18n._(msg`Failed to add the repository`));
}

export async function removeStoreRepo(repo: string): Promise<void> {
	const response = await apiFetch(`${BASE}/repos?repo=${encodeURIComponent(repo)}`, json("DELETE"));
	await parseApiResponse(response, i18n._(msg`Failed to remove the repository`));
}

export async function setStoreApproval(slug: string, approved: boolean): Promise<StoreItem> {
	const response = await apiFetch(
		`${BASE}/listings/${encodeURIComponent(slug)}`,
		json("PATCH", { approved }),
	);
	return parseApiResponse(response, i18n._(msg`Failed to change the listing`));
}
