/**
 * Site health and audit history across a multi-site deployment, for
 * Deployment Admins, and the media list export of one site.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

const BASE = `${API_BASE}/multisite`;

export interface SiteHealth {
	siteId: string;
	siteName: string;
	orgId: string;
	orgName: string;
	status: "active" | "disabled";
	database: { reachable: boolean; latencyMs: number | null };
	lastPublish: { at: string; collection: string; id: string } | null;
	lastWebhook: {
		at: string;
		event: string;
		status: "success" | "failed";
		httpStatus: number | null;
	} | null;
	backup: { lastAt: string | null; scheduled: boolean } | null;
	media: { count: number; unregisteredFiles: number | null; scanComplete: boolean } | null;
	scheduled: {
		upcoming: number;
		overdue: number;
		rejected: number;
		scheduler: { status: "healthy" | "stale" | "unknown"; lastCompletedAt: string | null };
	} | null;
}

export async function fetchSiteHealth(
	options: { signal?: AbortSignal } = {},
): Promise<{ items: SiteHealth[]; checkedAt: string }> {
	const response = await apiFetch(`${BASE}/health`, { signal: options.signal });
	return parseApiResponse(response, i18n._(msg`Failed to check site health`));
}

export interface AuditEntry {
	key: string;
	siteId: string;
	siteName: string;
	orgId: string;
	orgName: string;
	timestamp: string;
	action: string;
	resourceType: string;
	resourceId: string;
	collection: string | null;
	title: string | null;
	/** For a restored version, when that version was saved. */
	restoredFrom?: string | null;
	/** The version a publish, restore or rollback concerns, when the entry recorded it. */
	revisionId?: string | null;
	/** For a rollback, the version it replaced. */
	replacedRevisionId?: string | null;
	/** Whether the site still keeps the version the row's Roll back action restores. */
	versionAvailable?: boolean | null;
	userId: string | null;
	userName: string | null;
}

export interface AuditFilters {
	orgId?: string;
	siteId?: string;
	userId?: string;
	collection?: string;
	action?: string;
	/** Inclusive ISO datetime. */
	from?: string;
	/** Exclusive ISO datetime. */
	to?: string;
}

function auditSearch(filters: AuditFilters, extra: Record<string, string> = {}): URLSearchParams {
	const search = new URLSearchParams();
	for (const [key, value] of Object.entries({ ...filters, ...extra })) {
		if (value) search.set(key, value);
	}
	return search;
}

export async function fetchAuditHistory(
	filters: AuditFilters,
	cursor?: string,
	limit = 50,
	options: { signal?: AbortSignal } = {},
): Promise<{ items: AuditEntry[]; nextCursor?: string }> {
	const search = auditSearch(filters, { limit: String(limit), ...(cursor ? { cursor } : {}) });
	const response = await apiFetch(`${BASE}/audit?${search.toString()}`, { signal: options.signal });
	return parseApiResponse(response, i18n._(msg`Failed to load audit history`));
}

/** Downloads the entries matching `filters` as CSV. */
export function auditCsvUrl(filters: AuditFilters): string {
	return `${BASE}/audit?${auditSearch(filters, { format: "csv" }).toString()}`;
}

/** Downloads the current site's media library as CSV, with public URLs. */
export const MEDIA_LIST_CSV_URL = `${API_BASE}/admin/media-export`;
