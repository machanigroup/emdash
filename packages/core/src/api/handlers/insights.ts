import { hasPermission } from "@emdash-cms/auth";
import { sql, type Kysely } from "kysely";

import type { Database } from "../../database/types.js";
import { validateIdentifier } from "../../database/validate.js";
import { listOrganizations, listOrgSites, listSitesForUser } from "../../multisite/repository.js";
import { isMissingTableError } from "../../utils/db-errors.js";
import {
	collectionTitleInfo,
	describeEntries,
	entryKey,
	type CollectionTitleInfo,
} from "../entry-titles.js";
import { ErrorCode } from "../errors.js";
import type { ApiResult } from "../types.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";
import { findTaskPeople, type TaskPerson } from "./tasks.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const STALE_DRAFT_DAYS = 14;
export const NOT_UPDATED_DAYS = 182;
export const PUBLISHED_WEEKS = 12;
export const SCHEDULED_DAYS = 7;
const LIST_LIMIT = 10;
const REVIEW_SCAN_LIMIT = 200;
const EDITOR_ROLE = 40;

export interface InsightEntry {
	collection: string;
	collectionLabel: string;
	id: string;
	title: string;
	locale: string | null;
	/** When it was last saved, published, or is scheduled, depending on the list. */
	at: string;
	owner: TaskPerson | null;
}

export interface InsightList {
	total: number;
	items: InsightEntry[];
}

export interface InsightCount {
	total: number;
	/** Per collection, for links to each filtered list. Collections with none are left out. */
	byCollection: Array<{ collection: string; label: string; count: number }>;
}

export interface DashboardInsights {
	generatedAt: string;
	/** Drafts nobody saved for {@link STALE_DRAFT_DAYS} days, the oldest first. */
	staleDrafts: InsightList;
	/** Entries waiting for review, the longest waiting first. */
	inReview: InsightList;
	/** Entries published in each of the last {@link PUBLISHED_WEEKS} weeks (Monday to Sunday, UTC), the oldest first. */
	publishedPerWeek: Array<{ weekStart: string; count: number }>;
	/** Published entries not saved for {@link NOT_UPDATED_DAYS} days, the oldest first. */
	notUpdated: InsightList;
	/** Entries scheduled to publish in the next {@link SCHEDULED_DAYS} days, the soonest first. */
	scheduledThisWeek: InsightList;
	/** Published entries in collections with SEO fields that have no SEO description. */
	missingSeoDescription: InsightCount;
	/** Images in the media library with no alt text that aren't marked decorative. */
	imagesMissingAlt: number;
}

interface Row {
	id: string;
	author_id: string | null;
	at: string;
}

interface PartialList {
	total: number;
	rows: Array<Row & { collection: string }>;
}

function daysBefore(now: Date, days: number): string {
	return new Date(now.getTime() - days * DAY_MS).toISOString();
}

/** The Monday (UTC) starting the week `at` falls in, as YYYY-MM-DD. */
export function weekStart(at: Date): string {
	const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
	const offset = (day.getUTCDay() + 6) % 7;
	return new Date(day.getTime() - offset * DAY_MS).toISOString().slice(0, 10);
}

async function countAndList(
	db: Kysely<Database>,
	col: CollectionTitleInfo,
	where: ReturnType<typeof sql>,
	at: "updated_at" | "scheduled_at" | "published_at",
	direction: "asc" | "desc",
): Promise<PartialList> {
	validateIdentifier(col.slug, "collection");
	const table = sql.ref(`ec_${col.slug}`);
	const atRef = sql.ref(at);
	const order = direction === "asc" ? sql`ASC` : sql`DESC`;
	const [{ rows: counted }, { rows }] = await Promise.all([
		sql<{ count: number | string }>`SELECT COUNT(*) AS count FROM ${table} WHERE ${where}`.execute(
			db,
		),
		sql<Row>`
			SELECT id, author_id, ${atRef} AS at FROM ${table}
			WHERE ${where}
			ORDER BY ${atRef} ${order}, id ASC
			LIMIT ${LIST_LIMIT}
		`.execute(db),
	]);
	return {
		total: Number(counted[0]?.count ?? 0),
		rows: rows.map((row) => ({ ...row, collection: col.slug })),
	};
}

function merge(parts: PartialList[], direction: "asc" | "desc"): PartialList {
	const rows = parts
		.flatMap((part) => part.rows)
		.toSorted((a, b) => (direction === "asc" ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at)))
		.slice(0, LIST_LIMIT);
	return { total: parts.reduce((sum, part) => sum + part.total, 0), rows };
}

async function publishedDays(
	db: Kysely<Database>,
	col: CollectionTitleInfo,
	since: string,
): Promise<Array<{ day: string; count: number }>> {
	validateIdentifier(col.slug, "collection");
	const table = sql.ref(`ec_${col.slug}`);
	const { rows } = await sql<{ day: string; count: number | string }>`
		SELECT substr(published_at, 1, 10) AS day, COUNT(*) AS count FROM ${table}
		WHERE status = 'published' AND deleted_at IS NULL AND published_at >= ${since}
		GROUP BY substr(published_at, 1, 10)
	`.execute(db);
	return rows.map((row) => ({ day: row.day, count: Number(row.count) }));
}

async function missingSeo(db: Kysely<Database>, col: CollectionTitleInfo): Promise<number> {
	validateIdentifier(col.slug, "collection");
	const table = sql.ref(`ec_${col.slug}`);
	const { rows } = await sql<{ count: number | string }>`
		SELECT COUNT(*) AS count FROM ${table} e
		LEFT JOIN _emdash_seo s ON s.collection = ${col.slug} AND s.content_id = e.id
		WHERE e.status = 'published' AND e.deleted_at IS NULL
			AND (s.seo_description IS NULL OR TRIM(s.seo_description) = '')
	`.execute(db);
	return Number(rows[0]?.count ?? 0);
}

async function imagesMissingAlt(db: Kysely<Database>): Promise<number> {
	const row = await db
		.selectFrom("media")
		.select((eb) => eb.fn.countAll<number | string>().as("count"))
		.where("mime_type", "like", "image/%")
		.where("status", "=", "ready")
		.where("decorative", "=", 0)
		.where((eb) => eb.or([eb("alt", "is", null), eb(eb.fn("trim", ["alt"]), "=", "")]))
		.executeTakeFirst();
	return Number(row?.count ?? 0);
}

async function inReview(
	db: Kysely<Database>,
	collections: CollectionTitleInfo[],
): Promise<PartialList> {
	let requests: Array<{
		collection: string;
		entry_id: string;
		submitted_by: string | null;
		submitted_at: string;
	}>;
	try {
		requests = await db
			.selectFrom("_emdash_review_requests")
			.select(["collection", "entry_id", "submitted_by", "submitted_at"])
			.where("state", "=", "in_review")
			.orderBy("submitted_at", "asc")
			.limit(REVIEW_SCAN_LIMIT)
			.execute();
	} catch (error) {
		if (isMissingTableError(error)) return { total: 0, rows: [] };
		throw error;
	}
	const entries = await describeEntries(
		db,
		requests.map((request) => ({ collection: request.collection, id: request.entry_id })),
		collections,
	);
	const live = requests.filter((request) => {
		const entry = entries.get(entryKey(request.collection, request.entry_id));
		return entry && !entry.deletedAt;
	});
	return {
		total: live.length,
		rows: live.slice(0, LIST_LIMIT).map((request) => ({
			collection: request.collection,
			id: request.entry_id,
			author_id: request.submitted_by,
			at: request.submitted_at,
		})),
	};
}

function emptyWeeks(now: Date): Array<{ weekStart: string; count: number }> {
	const current = new Date(`${weekStart(now)}T00:00:00.000Z`);
	return Array.from({ length: PUBLISHED_WEEKS }, (_, index) => ({
		weekStart: new Date(current.getTime() - (PUBLISHED_WEEKS - 1 - index) * 7 * DAY_MS)
			.toISOString()
			.slice(0, 10),
		count: 0,
	}));
}

interface RawInsights {
	collections: CollectionTitleInfo[];
	staleDrafts: PartialList;
	inReview: PartialList;
	publishedPerWeek: Array<{ weekStart: string; count: number }>;
	notUpdated: PartialList;
	scheduledThisWeek: PartialList;
	missingSeoDescription: InsightCount;
	imagesMissingAlt: number;
}

async function computeInsights(db: Kysely<Database>, now: Date): Promise<RawInsights> {
	const collections = await collectionTitleInfo(db);
	const staleBefore = daysBefore(now, STALE_DRAFT_DAYS);
	const notUpdatedBefore = daysBefore(now, NOT_UPDATED_DAYS);
	const scheduledUntil = new Date(now.getTime() + SCHEDULED_DAYS * DAY_MS).toISOString();
	const nowIso = now.toISOString();
	const weeks = emptyWeeks(now);
	const firstWeek = `${weeks[0].weekStart}T00:00:00.000Z`;

	const perCollection = await Promise.all(
		collections.map(async (col) => {
			const [stale, old, scheduled, days, seo] = await Promise.all([
				countAndList(
					db,
					col,
					sql`status = 'draft' AND deleted_at IS NULL AND updated_at < ${staleBefore}`,
					"updated_at",
					"asc",
				),
				countAndList(
					db,
					col,
					sql`status = 'published' AND deleted_at IS NULL AND updated_at < ${notUpdatedBefore}`,
					"updated_at",
					"asc",
				),
				countAndList(
					db,
					col,
					sql`deleted_at IS NULL AND scheduled_at IS NOT NULL
						AND scheduled_at >= ${nowIso} AND scheduled_at < ${scheduledUntil}`,
					"scheduled_at",
					"asc",
				),
				publishedDays(db, col, firstWeek),
				col.hasSeo ? missingSeo(db, col) : Promise.resolve(0),
			]);
			return { col, stale, old, scheduled, days, seo };
		}),
	);

	const weekIndex = new Map(weeks.map((week, index) => [week.weekStart, index]));
	for (const part of perCollection) {
		for (const { day, count } of part.days) {
			const parsed = new Date(`${day}T00:00:00.000Z`);
			if (Number.isNaN(parsed.getTime())) continue;
			const index = weekIndex.get(weekStart(parsed));
			if (index !== undefined) weeks[index].count += count;
		}
	}

	const [review, images] = await Promise.all([inReview(db, collections), imagesMissingAlt(db)]);
	const seoByCollection = perCollection
		.filter((part) => part.seo > 0)
		.map((part) => ({ collection: part.col.slug, label: part.col.label, count: part.seo }));

	return {
		collections,
		staleDrafts: merge(
			perCollection.map((part) => part.stale),
			"asc",
		),
		inReview: review,
		publishedPerWeek: weeks,
		notUpdated: merge(
			perCollection.map((part) => part.old),
			"asc",
		),
		scheduledThisWeek: merge(
			perCollection.map((part) => part.scheduled),
			"asc",
		),
		missingSeoDescription: {
			total: seoByCollection.reduce((sum, part) => sum + part.count, 0),
			byCollection: seoByCollection,
		},
		imagesMissingAlt: images,
	};
}

/** Content insights for the current site's dashboard. */
export async function handleDashboardInsights(
	db: Kysely<Database>,
	options: { now?: Date } = {},
): Promise<ApiResult<DashboardInsights>> {
	try {
		const now = options.now ?? new Date();
		const raw = await computeInsights(db, now);
		const lists = [raw.staleDrafts, raw.inReview, raw.notUpdated, raw.scheduledThisWeek];
		const allRows = lists.flatMap((list) => list.rows);
		const [entries, people] = await Promise.all([
			describeEntries(db, allRows, raw.collections),
			findTaskPeople(
				db,
				allRows.map((row) => row.author_id),
			),
		]);
		const toList = (list: PartialList): InsightList => ({
			total: list.total,
			items: list.rows.flatMap((row) => {
				const entry = entries.get(entryKey(row.collection, row.id));
				if (!entry) return [];
				return [
					{
						collection: row.collection,
						collectionLabel: entry.collectionLabel,
						id: row.id,
						title: entry.title,
						locale: entry.locale,
						at: row.at,
						owner: row.author_id ? (people.get(row.author_id) ?? null) : null,
					},
				];
			}),
		});
		return {
			success: true,
			data: {
				generatedAt: now.toISOString(),
				staleDrafts: toList(raw.staleDrafts),
				inReview: toList(raw.inReview),
				publishedPerWeek: raw.publishedPerWeek,
				notUpdated: toList(raw.notUpdated),
				scheduledThisWeek: toList(raw.scheduledThisWeek),
				missingSeoDescription: raw.missingSeoDescription,
				imagesMissingAlt: raw.imagesMissingAlt,
			},
		};
	} catch (error) {
		console.error("[insights] computing content insights failed:", error);
		return {
			success: false,
			error: { code: ErrorCode.INSIGHTS_ERROR, message: "Failed to compute content insights" },
		};
	}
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
	/** Null when the site's database couldn't be read. */
	counts: SiteInsightCounts | null;
}

interface InsightSite {
	id: string;
	name: string;
	orgId: string;
	orgName: string;
}

/** Every active site for Deployment Admins; otherwise the sites where the person is an Editor or above. */
async function insightSites(
	ctx: Pick<MultiSiteHandlerContext, "controlPlane">,
	actor: MultiSiteActor,
): Promise<InsightSite[]> {
	if (hasPermission(actor, "sites:manage")) {
		const orgs = await listOrganizations(ctx.controlPlane, actor.id, { all: true });
		const perOrg = await Promise.all(
			orgs.map(async (org) =>
				(await listOrgSites(ctx.controlPlane, org.id))
					.filter((site) => site.status === "active")
					.map((site) => ({ id: site.id, name: site.name, orgId: org.id, orgName: org.name })),
			),
		);
		return perOrg.flat();
	}
	return (await listSitesForUser(ctx.controlPlane, actor.id))
		.filter((site) => site.role >= EDITOR_ROLE)
		.map((site) => ({ id: site.id, name: site.name, orgId: site.orgId, orgName: site.orgName }));
}

/** The same counts as the dashboard's insights, for each site the person may compare. */
export async function handleInsightsAcrossSites(
	ctx: Pick<MultiSiteHandlerContext, "controlPlane" | "siteDatabase">,
	actor: MultiSiteActor,
	options: { now?: Date } = {},
): Promise<ApiResult<{ items: SiteInsights[]; generatedAt: string }>> {
	try {
		const now = options.now ?? new Date();
		const sites = await insightSites(ctx, actor);
		const items = await Promise.all(
			sites.map(async (site): Promise<SiteInsights> => {
				const ref = {
					siteId: site.id,
					siteName: site.name,
					orgId: site.orgId,
					orgName: site.orgName,
				};
				try {
					const db = await ctx.siteDatabase(site.id);
					if (!db) return { ...ref, counts: null };
					const raw = await computeInsights(db, now);
					return {
						...ref,
						counts: {
							staleDrafts: raw.staleDrafts.total,
							inReview: raw.inReview.total,
							publishedLast12Weeks: raw.publishedPerWeek.reduce((sum, week) => sum + week.count, 0),
							notUpdated: raw.notUpdated.total,
							scheduledThisWeek: raw.scheduledThisWeek.total,
							missingSeoDescription: raw.missingSeoDescription.total,
							imagesMissingAlt: raw.imagesMissingAlt,
						},
					};
				} catch (error) {
					console.error(`[insights] reading site ${site.id} failed:`, error);
					return { ...ref, counts: null };
				}
			}),
		);
		return { success: true, data: { items, generatedAt: now.toISOString() } };
	} catch (error) {
		console.error("[insights] comparing sites failed:", error);
		return {
			success: false,
			error: { code: "MULTISITE_ERROR", message: "Failed to compare content insights" },
		};
	}
}
