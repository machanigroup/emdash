/**
 * The dashboard's operations overview of the current site: what was published
 * and what is in progress, new form submissions, the site's health, and who
 * changed what. Each section is computed only for callers allowed to see it.
 */

import { sql, type Kysely } from "kysely";

import { PluginStorageRepository } from "../../database/repositories/plugin-storage.js";
import type { Database } from "../../database/types.js";
import { validateIdentifier } from "../../database/validate.js";
import type { Storage } from "../../storage/types.js";
import type { ApiResult } from "../types.js";
import { getBackupSettings, listBackupArchives } from "./backup.js";
import {
	AUDIT_COLLECTION,
	AUDIT_INDEXES,
	AUDIT_PLUGIN_ID,
	lastPublish,
	lastWebhook,
	scheduledHealth,
	type SiteHealth,
} from "./multisite-ops.js";

const FORMS_PLUGIN_ID = "emdash-forms";
const FORMS_INDEXES = ["status", "createdAt"];
const SUBMISSION_INDEXES = ["formId", "status", "starred", "createdAt"];
const FORMS_LIMIT = 100;
const PUBLISHING_LIMIT = 5;
const ACTIVITY_LIMIT = 8;
const DEFAULT_LEADS_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface OverviewEntry {
	id: string;
	collection: string;
	collectionLabel: string;
	title: string;
	locale: string | null;
	/** When it was published, for recently published entries; when it was last saved, for drafts. */
	at: string;
	authorId: string | null;
	/** Whether the caller wrote it. */
	mine: boolean;
}

export interface DashboardPublishing {
	recentlyPublished: OverviewEntry[];
	/** Drafts, the caller's own first, then the most recently saved. */
	drafts: OverviewEntry[];
	draftCount: number;
	myDraftCount: number;
}

export interface DashboardLeads {
	/** The start of the count: the caller's last visit, or a week ago. */
	since: string;
	total: number;
	/** Every form with new submissions, the most first. */
	forms: Array<{ id: string; name: string; count: number }>;
	formCount: number;
}

export type DashboardSiteHealth = Pick<SiteHealth, "lastPublish" | "lastWebhook" | "scheduled"> & {
	backup: { lastAt: string | null; scheduled: boolean; storage: boolean } | null;
};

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

export interface DashboardActivity {
	/** Where the entries come from: the Audit log plugin, or saved revisions when it has none. */
	source: "audit" | "revisions";
	items: DashboardActivityItem[];
}

export interface DashboardOverview {
	publishing?: DashboardPublishing;
	leads?: DashboardLeads;
	health?: DashboardSiteHealth;
	activity?: DashboardActivity;
}

export interface DashboardOverviewOptions {
	userId: string;
	publishing: boolean;
	leads: boolean;
	health: boolean;
	activity: boolean;
	/** ISO lower bound for new form submissions. */
	since?: string;
	storage?: Storage | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
	return typeof value === "string" && value !== "" ? value : null;
}

interface CollectionInfo {
	slug: string;
	label: string;
	hasTitle: boolean;
}

async function collectionInfo(db: Kysely<Database>): Promise<CollectionInfo[]> {
	const [collections, titled] = await Promise.all([
		db.selectFrom("_emdash_collections").select(["slug", "label"]).orderBy("slug").execute(),
		db
			.selectFrom("_emdash_fields as f")
			.innerJoin("_emdash_collections as c", "c.id", "f.collection_id")
			.select("c.slug as slug")
			.where("f.slug", "=", "title")
			.execute(),
	]);
	const withTitle = new Set(titled.map((row) => row.slug));
	return collections.map((col) => ({ ...col, hasTitle: withTitle.has(col.slug) }));
}

interface EntryRow {
	id: string;
	title: string;
	locale: string | null;
	at: string;
	author_id: string | null;
}

function toEntry(col: CollectionInfo, row: EntryRow, userId: string): OverviewEntry {
	return {
		id: row.id,
		collection: col.slug,
		collectionLabel: col.label,
		title: row.title,
		locale: row.locale,
		at: row.at,
		authorId: row.author_id,
		mine: row.author_id === userId,
	};
}

function newestFirst(a: OverviewEntry, b: OverviewEntry): number {
	return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
}

async function publishing(
	db: Kysely<Database>,
	collections: CollectionInfo[],
	userId: string,
): Promise<DashboardPublishing> {
	const perCollection = await Promise.all(
		collections.map(async (col) => {
			validateIdentifier(col.slug);
			const table = sql.ref(`ec_${col.slug}`);
			const title = col.hasTitle ? sql`COALESCE(title, slug, id)` : sql`COALESCE(slug, id)`;
			const [published, drafts, counts] = await Promise.all([
				sql<EntryRow>`
					SELECT id, ${title} AS title, locale, published_at AS at, author_id
					FROM ${table}
					WHERE deleted_at IS NULL AND status = 'published' AND published_at IS NOT NULL
					ORDER BY published_at DESC
					LIMIT ${PUBLISHING_LIMIT}
				`.execute(db),
				sql<EntryRow>`
					SELECT id, ${title} AS title, locale, updated_at AS at, author_id
					FROM ${table}
					WHERE deleted_at IS NULL AND status = 'draft'
					ORDER BY CASE WHEN author_id = ${userId} THEN 0 ELSE 1 END, updated_at DESC
					LIMIT ${PUBLISHING_LIMIT}
				`.execute(db),
				sql<{ drafts: number | string | null; mine: number | string | null }>`
					SELECT
						COUNT(*) AS drafts,
						SUM(CASE WHEN author_id = ${userId} THEN 1 ELSE 0 END) AS mine
					FROM ${table}
					WHERE deleted_at IS NULL AND status = 'draft'
				`.execute(db),
			]);
			return {
				published: published.rows.map((row) => toEntry(col, row, userId)),
				drafts: drafts.rows.map((row) => toEntry(col, row, userId)),
				draftCount: Number(counts.rows[0]?.drafts ?? 0),
				myDraftCount: Number(counts.rows[0]?.mine ?? 0),
			};
		}),
	);
	const drafts = perCollection.flatMap((col) => col.drafts);
	return {
		recentlyPublished: perCollection
			.flatMap((col) => col.published)
			.toSorted(newestFirst)
			.slice(0, PUBLISHING_LIMIT),
		drafts: [
			...drafts.filter((entry) => entry.mine).toSorted(newestFirst),
			...drafts.filter((entry) => !entry.mine).toSorted(newestFirst),
		].slice(0, PUBLISHING_LIMIT),
		draftCount: perCollection.reduce((sum, col) => sum + col.draftCount, 0),
		myDraftCount: perCollection.reduce((sum, col) => sum + col.myDraftCount, 0),
	};
}

async function leads(db: Kysely<Database>, since: string): Promise<DashboardLeads> {
	const forms = new PluginStorageRepository(db, FORMS_PLUGIN_ID, "forms", FORMS_INDEXES);
	const submissions = new PluginStorageRepository(
		db,
		FORMS_PLUGIN_ID,
		"submissions",
		SUBMISSION_INDEXES,
	);
	const page = await forms.query({ limit: FORMS_LIMIT });
	const counted = await Promise.all(
		page.items.map(async (item) => ({
			id: item.id,
			name: (isRecord(item.data) && str(item.data.name)) || item.id,
			count: await submissions.count({ formId: item.id, createdAt: { gt: since } }),
		})),
	);
	const withNew = counted.filter((form) => form.count > 0).toSorted((a, b) => b.count - a.count);
	return {
		since,
		total: withNew.reduce((sum, form) => sum + form.count, 0),
		forms: withNew,
		formCount: page.items.length,
	};
}

async function settle<T>(label: string, work: () => Promise<T>): Promise<T | null> {
	try {
		return await work();
	} catch (error) {
		console.error(`[emdash:dashboard] reading ${label} failed:`, error);
		return null;
	}
}

async function health(
	db: Kysely<Database>,
	storage: Storage | null,
	now: Date,
): Promise<DashboardSiteHealth> {
	const [publish, webhook, backup, scheduled] = await Promise.all([
		settle("the last publish", () => lastPublish(db)),
		settle("webhook deliveries", () => lastWebhook(db)),
		settle("backups", async () => {
			const settings = await getBackupSettings(db);
			const archives = storage ? await listBackupArchives(storage) : null;
			const newest = archives?.success ? archives.data[0] : undefined;
			return {
				lastAt: newest?.lastModified ?? null,
				scheduled: settings.enabled,
				storage: storage !== null,
			};
		}),
		settle("scheduled publishing", () => scheduledHealth(db, now)),
	]);
	return { lastPublish: publish, lastWebhook: webhook, backup, scheduled };
}

async function userNames(
	db: Kysely<Database>,
	ids: Array<string | null>,
): Promise<Map<string, string>> {
	const unique = [...new Set(ids.filter((id): id is string => id !== null))];
	if (unique.length === 0) return new Map();
	const rows = await db
		.selectFrom("users")
		.select(["id", "name", "email"])
		.where("id", "in", unique)
		.execute();
	return new Map(rows.map((row) => [row.id, row.name || row.email]));
}

async function auditActivity(db: Kysely<Database>): Promise<DashboardActivityItem[]> {
	const entries = new PluginStorageRepository(db, AUDIT_PLUGIN_ID, AUDIT_COLLECTION, AUDIT_INDEXES);
	const page = await entries.query({ orderBy: { timestamp: "desc" }, limit: ACTIVITY_LIMIT });
	return page.items.flatMap(({ id, data }) => {
		if (!isRecord(data) || typeof data.timestamp !== "string") return [];
		const metadata = isRecord(data.metadata) ? data.metadata : {};
		return [
			{
				key: id,
				at: data.timestamp,
				action: str(data.action) ?? "update",
				collection: str(data.collection),
				resourceId: str(data.resourceId) ?? "",
				resourceType: data.resourceType === "media" ? "media" : "content",
				title: str(metadata.title) ?? str(metadata.filename),
				userId: str(data.userId),
				userName: null,
			},
		];
	});
}

function revisionTitle(data: string): string | null {
	try {
		const parsed: unknown = JSON.parse(data);
		return isRecord(parsed) ? (str(parsed.title) ?? str(parsed._slug) ?? str(parsed.slug)) : null;
	} catch {
		return null;
	}
}

async function revisionActivity(db: Kysely<Database>): Promise<DashboardActivityItem[]> {
	const rows = await db
		.selectFrom("revisions")
		.select(["id", "collection", "entry_id", "data", "author_id", "created_at", "published_at"])
		.where("kind", "is", null)
		.orderBy("created_at", "desc")
		.limit(ACTIVITY_LIMIT)
		.execute();
	return rows.map((row) => ({
		key: row.id,
		at: row.created_at,
		action: row.published_at ? "publish" : "update",
		collection: row.collection,
		resourceId: row.entry_id,
		resourceType: "content",
		title: revisionTitle(row.data),
		userId: row.author_id,
		userName: null,
	}));
}

async function activity(db: Kysely<Database>): Promise<DashboardActivity> {
	const audit = (await settle("the audit log", () => auditActivity(db))) ?? [];
	const source = audit.length > 0 ? "audit" : "revisions";
	const items = source === "audit" ? audit : await revisionActivity(db);
	const names = await userNames(
		db,
		items.map((item) => item.userId),
	);
	return {
		source,
		items: items.map((item) => ({
			...item,
			userName: item.userId ? (names.get(item.userId) ?? null) : null,
		})),
	};
}

/**
 * The sections of the dashboard overview the caller may see, read in parallel.
 */
export async function handleDashboardOverview(
	db: Kysely<Database>,
	options: DashboardOverviewOptions,
	now = new Date(),
): Promise<ApiResult<DashboardOverview>> {
	try {
		const since = options.since ?? new Date(now.getTime() - DEFAULT_LEADS_WINDOW_MS).toISOString();
		const collections = options.publishing ? await collectionInfo(db) : [];
		const [publishingData, leadsData, healthData, activityData] = await Promise.all([
			options.publishing ? publishing(db, collections, options.userId) : undefined,
			options.leads ? leads(db, since) : undefined,
			options.health ? health(db, options.storage ?? null, now) : undefined,
			options.activity ? activity(db) : undefined,
		]);
		return {
			success: true,
			data: {
				...(publishingData ? { publishing: publishingData } : {}),
				...(leadsData ? { leads: leadsData } : {}),
				...(healthData ? { health: healthData } : {}),
				...(activityData ? { activity: activityData } : {}),
			},
		};
	} catch (error) {
		console.error("Dashboard overview error:", error);
		return {
			success: false,
			error: { code: "DASHBOARD_OVERVIEW_ERROR", message: "Failed to load the dashboard overview" },
		};
	}
}
