/**
 * Tasks people assign each other, the "For me" inbox, and content insights
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";
import type { NotificationItem } from "./notifications.js";

export interface TaskPerson {
	id: string;
	name: string | null;
	avatarUrl: string | null;
}

export interface TaskEntry {
	collection: string;
	collectionLabel: string;
	id: string;
	locale: string | null;
	title: string;
}

export type TaskStatus = "open" | "done";

export interface TaskItem {
	id: string;
	title: string;
	description: string | null;
	status: TaskStatus;
	/** A calendar date, YYYY-MM-DD. */
	dueDate: string | null;
	overdue: boolean;
	assignee: TaskPerson | null;
	createdBy: TaskPerson | null;
	completedBy: TaskPerson | null;
	completedAt: string | null;
	entry: TaskEntry | null;
	createdAt: string;
	updatedAt: string;
	can: { edit: boolean; delete: boolean };
}

export interface TaskPage {
	items: TaskItem[];
	nextCursor?: string;
	total: number;
}

export interface TaskListOptions {
	status?: TaskStatus | "all";
	assignee?: string;
	collection?: string;
	entryId?: string;
	overdue?: boolean;
	order?: "due" | "recent";
	limit?: number;
	cursor?: string;
}

export interface TaskInput {
	title: string;
	description?: string | null;
	assigneeId?: string | null;
	dueDate?: string | null;
	entry?: { collection: string; id: string; locale?: string | null } | null;
}

export type TaskChanges = Partial<Omit<TaskInput, "entry">> & { status?: TaskStatus };

export const TASKS_QUERY_KEY = ["tasks"] as const;

export async function fetchTasks(options: TaskListOptions = {}): Promise<TaskPage> {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(options)) {
		if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
	}
	const response = await apiFetch(`${API_BASE}/tasks?${params}`);
	return parseApiResponse<TaskPage>(response, i18n._(msg`Failed to load tasks`));
}

export async function createTask(input: TaskInput): Promise<TaskItem> {
	const response = await apiFetch(`${API_BASE}/tasks`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	const data = await parseApiResponse<{ task: TaskItem }>(
		response,
		i18n._(msg`Failed to create the task`),
	);
	return data.task;
}

export async function updateTask(id: string, changes: TaskChanges): Promise<TaskItem> {
	const response = await apiFetch(`${API_BASE}/tasks/${encodeURIComponent(id)}`, {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(changes),
	});
	const data = await parseApiResponse<{ task: TaskItem }>(
		response,
		i18n._(msg`Failed to update the task`),
	);
	return data.task;
}

export async function deleteTask(id: string): Promise<void> {
	const response = await apiFetch(`${API_BASE}/tasks/${encodeURIComponent(id)}`, {
		method: "DELETE",
	});
	await parseApiResponse(response, i18n._(msg`Failed to delete the task`));
}

export async function searchAssignees(query: string): Promise<TaskPerson[]> {
	const response = await apiFetch(
		`${API_BASE}/tasks/assignees?${new URLSearchParams({ q: query })}`,
	);
	const data = await parseApiResponse<{ items: TaskPerson[] }>(
		response,
		i18n._(msg`Failed to load people`),
	);
	return data.items;
}

export interface TaskSummary {
	open: number;
	overdue: number;
	byAssignee: Array<{ person: TaskPerson | null; open: number; overdue: number }>;
}

export async function fetchTaskSummary(): Promise<TaskSummary> {
	const response = await apiFetch(`${API_BASE}/tasks/summary`);
	return parseApiResponse<TaskSummary>(response, i18n._(msg`Failed to load tasks`));
}

export interface ReviewWaiting {
	collection: string;
	entryId: string;
	locale: string | null;
	title: string;
	submittedBy: TaskPerson | null;
	submittedAt: string;
	approvals: number;
	required: number;
}

export interface ForMeDraft {
	collection: string;
	collectionLabel: string;
	id: string;
	locale: string | null;
	title: string;
	updatedAt: string;
}

export interface ForMeSite {
	tasks: { items: TaskItem[]; total: number; overdue: number };
	mentions: { items: NotificationItem[]; total: number };
	/** Null when the site doesn't review entries before publishing. */
	reviews: { items: ReviewWaiting[]; total: number } | null;
	drafts: { items: ForMeDraft[]; total: number };
}

export interface ForMeSiteRef {
	id: string;
	name: string;
	orgId: string;
	orgName: string;
}

/** One site's inbox; `site` is null outside a multi-site admin. */
export interface ForMeGroup {
	site: ForMeSiteRef | null;
	data: ForMeSite | null;
}

const FOR_ME_LIMIT = 50;

/**
 * The signed-in person's inbox: on the shared admin of a multi-site
 * deployment, every site they belong to; otherwise this site.
 */
export async function fetchForMe(
	acrossSites: boolean,
	tasks: TaskStatus = "open",
): Promise<ForMeGroup[]> {
	const params = new URLSearchParams({ limit: String(FOR_ME_LIMIT), tasks });
	if (acrossSites) {
		const response = await apiFetch(`${API_BASE}/multisite/for-me?${params}`);
		const data = await parseApiResponse<{
			sites: Array<{ site: ForMeSiteRef; data?: ForMeSite; error?: true }>;
		}>(response, i18n._(msg`Failed to load your inbox`));
		return data.sites.map((entry) => ({ site: entry.site, data: entry.data ?? null }));
	}
	const response = await apiFetch(`${API_BASE}/for-me?${params}`);
	const data = await parseApiResponse<ForMeSite>(response, i18n._(msg`Failed to load your inbox`));
	return [{ site: null, data }];
}

export const FOR_ME_PAGE_LIMIT = FOR_ME_LIMIT;

export interface InsightEntry {
	collection: string;
	collectionLabel: string;
	id: string;
	title: string;
	locale: string | null;
	at: string;
	owner: TaskPerson | null;
}

export interface InsightList {
	total: number;
	items: InsightEntry[];
}

export interface DashboardInsights {
	generatedAt: string;
	staleDrafts: InsightList;
	inReview: InsightList;
	publishedPerWeek: Array<{ weekStart: string; count: number }>;
	notUpdated: InsightList;
	scheduledThisWeek: InsightList;
	missingSeoDescription: {
		total: number;
		byCollection: Array<{ collection: string; label: string; count: number }>;
	};
	imagesMissingAlt: number;
}

export async function fetchDashboardInsights(): Promise<DashboardInsights> {
	const response = await apiFetch(`${API_BASE}/dashboard/insights`);
	return parseApiResponse<DashboardInsights>(
		response,
		i18n._(msg`Failed to load content insights`),
	);
}

export interface SiteInsightCounts {
	staleDrafts: number;
	inReview: number;
	publishedLast12Weeks: number;
	notUpdated: number;
	scheduledThisWeek: number;
	missingSeoDescription: number;
	imagesMissingAlt: number;
}

export interface SiteInsights {
	siteId: string;
	siteName: string;
	orgId: string;
	orgName: string;
	counts: SiteInsightCounts | null;
}

export async function fetchSiteInsights(): Promise<{ items: SiteInsights[]; generatedAt: string }> {
	const response = await apiFetch(`${API_BASE}/multisite/insights`);
	return parseApiResponse(response, i18n._(msg`Failed to load content insights`));
}

/** Today's date in the browser's timezone, as YYYY-MM-DD. */
export function localToday(now: Date = new Date()): string {
	const year = now.getFullYear();
	const month = String(now.getMonth() + 1).padStart(2, "0");
	const day = String(now.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** Where an item on `siteId` opens: in this admin, or by switching the shared admin to its site. */
export function siteAdminHref(path: string, siteId: string | null): string {
	const url = new URL(`/_emdash/admin${path}`, window.location.origin);
	if (siteId) url.searchParams.set("site", siteId);
	return `${url.pathname}${url.search}`;
}
