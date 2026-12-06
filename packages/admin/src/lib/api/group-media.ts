/**
 * The Group library: media every site of a multi-site deployment can pick
 * from, with a folder per company and a brand kit for each company.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";

import { API_BASE, apiFetch, fetchManifest, parseApiResponse } from "./client.js";
import { normalizeMediaSearch, type MediaItem, type MediaProviderItem } from "./media.js";

const BASE = `${API_BASE}/multisite/group-media`;

/** The media source id pickers use for the Group library. */
export const GROUP_SOURCE_ID = "group";

export type BrandRole = "logo_light" | "logo_dark" | "icon" | "photography";

export interface GroupMediaItem {
	id: string;
	filename: string;
	mimeType: string;
	size: number | null;
	width: number | null;
	height: number | null;
	url: string;
	storageKey: string;
	alt: string | null;
	caption: string | null;
	photographer: string | null;
	credit: string | null;
	licence: string | null;
	licenceExpiresAt: string | null;
	expired: boolean;
	orgId: string | null;
	orgName: string | null;
	brandRole: BrandRole | null;
	tags: string[];
	allowedOrgIds: string[];
	blurhash: string | null;
	dominantColor: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface GroupMediaPage {
	items: GroupMediaItem[];
	nextCursor?: string;
	totalCount: number;
}

export interface BrandAdmin {
	userId: string;
	name: string | null;
	email: string;
	addedAt: string;
}

export interface GroupLibraryOverview {
	configured: boolean;
	canManage: boolean;
	isDeploymentAdmin: boolean;
	orgs: Array<{ id: string; name: string; assetCount: number }>;
	groupAssetCount: number;
	tags: string[];
	admins?: BrandAdmin[];
}

export interface GroupMediaFilters {
	q?: string;
	tag?: string;
	folder?: string;
	brandRole?: BrandRole | "any";
	expired?: boolean;
	mimeType?: string | string[];
	siteId?: string;
	cursor?: string;
	limit?: number;
}

export interface GroupMediaUpdate {
	alt?: string | null;
	caption?: string | null;
	photographer?: string | null;
	credit?: string | null;
	licence?: string | null;
	licenceExpiresAt?: string | null;
	orgId?: string | null;
	brandRole?: BrandRole | null;
	tags?: string[];
	allowedOrgIds?: string[];
}

export interface GroupMediaBulkUpdate {
	ids: string[];
	addTags?: string[];
	removeTags?: string[];
	photographer?: string | null;
	credit?: string | null;
	licence?: string | null;
	licenceExpiresAt?: string | null;
	orgId?: string | null;
	allowedOrgIds?: string[];
}

export interface GroupMediaUsage {
	sites: Array<{
		siteId: string;
		siteName: string;
		entries: Array<{ collection: string; contentId: string; title: string | null }>;
	}>;
	total: number;
}

export interface BrandToken {
	name: string;
	value: string;
}

export interface BrandKit {
	orgId: string;
	orgName: string;
	colours: BrandToken[];
	fonts: BrandToken[];
	assets: GroupMediaItem[];
}

function jsonInit(method: string, body: unknown): RequestInit {
	return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export async function fetchGroupLibraryOverview(
	options: { signal?: AbortSignal } = {},
): Promise<GroupLibraryOverview> {
	const response = await apiFetch(`${BASE}/overview`, { signal: options.signal });
	return parseApiResponse<GroupLibraryOverview>(
		response,
		i18n._(msg`Failed to load the Group library`),
	);
}

export async function fetchGroupMedia(filters: GroupMediaFilters = {}): Promise<GroupMediaPage> {
	const params = new URLSearchParams();
	const q = normalizeMediaSearch(filters.q);
	if (q) params.set("q", q);
	if (filters.tag) params.set("tag", filters.tag);
	if (filters.folder) params.set("folder", filters.folder);
	if (filters.brandRole) params.set("brandRole", filters.brandRole);
	if (filters.expired) params.set("expired", "1");
	const mimeType = Array.isArray(filters.mimeType) ? filters.mimeType.join(",") : filters.mimeType;
	if (mimeType) params.set("mimeType", mimeType);
	if (filters.siteId) params.set("siteId", filters.siteId);
	if (filters.cursor) params.set("cursor", filters.cursor);
	if (filters.limit) params.set("limit", String(filters.limit));
	const query = params.toString();
	const response = await apiFetch(`${BASE}${query ? `?${query}` : ""}`);
	return parseApiResponse<GroupMediaPage>(response, i18n._(msg`Failed to load the Group library`));
}

export async function uploadGroupMedia(
	file: File,
	options: { orgId?: string | null; brandRole?: BrandRole | null } = {},
): Promise<GroupMediaItem> {
	const form = new FormData();
	form.append("file", file);
	if (options.orgId) form.append("orgId", options.orgId);
	if (options.brandRole) form.append("brandRole", options.brandRole);
	const response = await apiFetch(BASE, { method: "POST", body: form });
	const data = await parseApiResponse<{ item: GroupMediaItem }>(
		response,
		i18n._(msg`Failed to add the file`),
	);
	return data.item;
}

export async function updateGroupMedia(
	id: string,
	update: GroupMediaUpdate,
): Promise<GroupMediaItem> {
	const response = await apiFetch(`${BASE}/${encodeURIComponent(id)}`, jsonInit("PATCH", update));
	const data = await parseApiResponse<{ item: GroupMediaItem }>(
		response,
		i18n._(msg`Failed to save the asset`),
	);
	return data.item;
}

export async function bulkUpdateGroupMedia(input: GroupMediaBulkUpdate): Promise<number> {
	const response = await apiFetch(`${BASE}/bulk`, jsonInit("POST", input));
	const data = await parseApiResponse<{ updated: number }>(
		response,
		i18n._(msg`Failed to save the assets`),
	);
	return data.updated;
}

export async function replaceGroupMediaFile(id: string, file: File): Promise<GroupMediaItem> {
	const form = new FormData();
	form.append("file", file);
	const response = await apiFetch(`${BASE}/${encodeURIComponent(id)}/file`, {
		method: "PUT",
		body: form,
	});
	const data = await parseApiResponse<{ item: GroupMediaItem }>(
		response,
		i18n._(msg`Failed to replace the file`),
	);
	return data.item;
}

export async function deleteGroupMedia(id: string): Promise<void> {
	const response = await apiFetch(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
	await parseApiResponse<{ deleted: true }>(response, i18n._(msg`Failed to delete the asset`));
}

export async function fetchGroupMediaUsage(id: string): Promise<GroupMediaUsage> {
	const response = await apiFetch(`${BASE}/${encodeURIComponent(id)}/usage`);
	return parseApiResponse<GroupMediaUsage>(
		response,
		i18n._(msg`Failed to load where the asset is used`),
	);
}

export async function addBrandAdmin(email: string): Promise<BrandAdmin[]> {
	const response = await apiFetch(`${BASE}/admins`, jsonInit("POST", { email }));
	const data = await parseApiResponse<{ admins: BrandAdmin[] }>(
		response,
		i18n._(msg`Failed to add the brand admin`),
	);
	return data.admins;
}

export async function removeBrandAdmin(userId: string): Promise<BrandAdmin[]> {
	const response = await apiFetch(`${BASE}/admins?userId=${encodeURIComponent(userId)}`, {
		method: "DELETE",
	});
	const data = await parseApiResponse<{ admins: BrandAdmin[] }>(
		response,
		i18n._(msg`Failed to remove the brand admin`),
	);
	return data.admins;
}

export async function fetchBrandKit(orgId: string): Promise<BrandKit> {
	const response = await apiFetch(`${BASE}/brand-kit/${encodeURIComponent(orgId)}`);
	return parseApiResponse<BrandKit>(response, i18n._(msg`Failed to load the brand kit`));
}

export async function saveBrandKit(
	orgId: string,
	input: { colours: BrandToken[]; fonts: BrandToken[] },
): Promise<BrandKit> {
	const response = await apiFetch(
		`${BASE}/brand-kit/${encodeURIComponent(orgId)}`,
		jsonInit("PUT", input),
	);
	return parseApiResponse<BrandKit>(response, i18n._(msg`Failed to save the brand kit`));
}

/** A Group library asset as a picker item, with its public URL as the preview. */
export function groupItemToProviderItem(item: GroupMediaItem): MediaProviderItem {
	return {
		id: item.id,
		filename: item.filename,
		mimeType: item.mimeType,
		size: item.size ?? undefined,
		width: item.width ?? undefined,
		height: item.height ?? undefined,
		alt: item.alt ?? undefined,
		caption: item.caption ?? undefined,
		blurhash: item.blurhash ?? undefined,
		dominantColor: item.dominantColor ?? undefined,
		previewUrl: item.url,
		meta: { expired: item.expired, credit: item.credit ?? undefined },
	};
}

/**
 * The media item content stores for a Group library pick: the asset's id
 * under the `group` provider, with its absolute URL, so a site renders it
 * without a lookup and its media usage index records the use.
 */
export function groupItemToMediaItem(item: MediaProviderItem): MediaItem {
	return {
		id: item.id,
		filename: item.filename,
		mimeType: item.mimeType,
		url: item.previewUrl ?? "",
		size: item.size ?? 0,
		width: item.width,
		height: item.height,
		blurhash: item.blurhash,
		dominantColor: item.dominantColor,
		alt: item.alt,
		caption: item.caption,
		createdAt: new Date().toISOString(),
		provider: GROUP_SOURCE_ID,
	};
}

/**
 * The Group library as a media source for the site being managed, or null
 * outside the shared admin of a deployment with a Group library.
 */
export function useGroupLibrarySource(enabled = true): { siteId: string } | null {
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest, enabled });
	const siteId = manifest?.multiSite?.siteId ?? null;
	return enabled && siteId && manifest?.multiSite?.groupLibrary ? { siteId } : null;
}
