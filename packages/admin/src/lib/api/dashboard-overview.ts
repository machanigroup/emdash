/**
 * The dashboard's operations overview, and the optional sources it shows when
 * the server has them: the review queue, unread notifications and the plugin store.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

export interface OverviewEntry {
	id: string;
	collection: string;
	collectionLabel: string;
	title: string;
	locale: string | null;
	at: string;
	authorId: string | null;
	mine: boolean;
}

export interface DashboardPublishing {
	recentlyPublished: OverviewEntry[];
	drafts: OverviewEntry[];
	draftCount: number;
	myDraftCount: number;
}

export interface DashboardLeads {
	since: string;
	total: number;
	forms: Array<{ id: string; name: string; count: number }>;
	formCount: number;
}

export interface DashboardSiteHealth {
	lastPublish: { at: string; collection: string; id: string } | null;
	lastWebhook: {
		at: string;
		event: string;
		status: "success" | "failed";
		httpStatus: number | null;
	} | null;
	backup: { lastAt: string | null; scheduled: boolean; storage: boolean } | null;
	scheduled: {
		upcoming: number;
		overdue: number;
		rejected: number;
		scheduler: { status: "healthy" | "stale" | "unknown"; lastCompletedAt: string | null };
	} | null;
}

export interface DashboardActivityItem {
	key: string;
	at: string;
	action: string;
	collection: string | null;
	resourceId: string;
	resourceType: "content" | "media";
	title: string | null;
	userId: string | null;
	userName: string | null;
}

export interface DashboardOverview {
	publishing?: DashboardPublishing;
	leads?: DashboardLeads;
	health?: DashboardSiteHealth;
	activity?: { source: "audit" | "revisions"; items: DashboardActivityItem[] };
}

export async function fetchDashboardOverview(since?: string | null): Promise<DashboardOverview> {
	const query = since ? `?${new URLSearchParams({ since }).toString()}` : "";
	const response = await apiFetch(`${API_BASE}/dashboard/overview${query}`);
	return parseApiResponse(response, i18n._(msg`Failed to load the dashboard overview`));
}

/**
 * Dashboard widgets that read an API this server may not have yet. Each one asks
 * the server and hides when the API is missing; one set to false never asks.
 */
export const DASHBOARD_FEATURES = {
	reviews: true,
	notifications: true,
	pluginStore: true,
	/** Waiting for a tasks API. */
	tasks: false,
} as const;

/** Resolves null when the server doesn't have the endpoint. */
async function fetchOptional<T>(url: string): Promise<T | null> {
	const response = await apiFetch(url);
	if (response.status === 404 || response.status === 405) return null;
	return parseApiResponse<T>(response, i18n._(msg`Failed to load the dashboard`));
}

/** Entries waiting for the user's review, or null when the site has no review cycle. */
export async function fetchReviewSummary(): Promise<{ count: number } | null> {
	const queue = await fetchOptional<{ items: unknown[]; required: number }>(
		`${API_BASE}/reviews?limit=50`,
	);
	if (!queue || !(queue.required > 0)) return null;
	return { count: queue.items.length };
}

/** The user's unread notifications and mentions, or null when the server has no inbox. */
export async function fetchUnreadSummary(): Promise<{ count: number } | null> {
	const unread = await fetchOptional<{ count: number }>(`${API_BASE}/notifications/unread`);
	return unread ? { count: unread.count ?? 0 } : null;
}

interface PluginStoreOverview {
	items: Array<{ slug: string; approved: boolean; latestVersion: string | null }>;
	sites: Array<{
		status: string;
		plugins: Record<string, { installed: boolean; installedVersion: string | null }>;
	}>;
}

/** Plugins sites run at an older version than the store's approved release. */
export async function fetchPluginStoreSummary(): Promise<{ updates: number } | null> {
	const store = await fetchOptional<PluginStoreOverview>(`${API_BASE}/multisite/plugin-store`);
	if (!store) return null;
	let updates = 0;
	for (const item of store.items) {
		if (!item.approved || !item.latestVersion) continue;
		for (const site of store.sites) {
			const installed = site.plugins[item.slug];
			if (installed?.installed && installed.installedVersion !== item.latestVersion) updates++;
		}
	}
	return { updates };
}

const LAST_VISIT_PREFIX = "emdash:dashboard:last-visit:";

export function lastVisitKey(userId: string, siteId: string | null): string {
	return `${LAST_VISIT_PREFIX}${siteId ?? "site"}:${userId}`;
}

export function readLastVisit(key: string): string | null {
	try {
		const value = window.localStorage.getItem(key);
		return value && !Number.isNaN(Date.parse(value)) ? value : null;
	} catch {
		return null;
	}
}

export function writeLastVisit(key: string, at: Date): void {
	try {
		window.localStorage.setItem(key, at.toISOString());
	} catch {
		// Without storage every visit counts the last week.
	}
}
