import { sql, type Kysely } from "kysely";

import { TaskRepository } from "../../database/repositories/tasks.js";
import type { Database } from "../../database/types.js";
import { validateIdentifier } from "../../database/validate.js";
import { listSitesForUser } from "../../multisite/repository.js";
import { NotificationRepository } from "../../notifications/repository.js";
import { calendarDate } from "../../tasks/notifications.js";
import { isMissingTableError } from "../../utils/db-errors.js";
import { editorialMinRole } from "../authorize.js";
import { collectionTitleInfo, describeEntries, entryKey } from "../entry-titles.js";
import { ErrorCode } from "../errors.js";
import type { ApiResult } from "../types.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";
import { actorsById, type NotificationView } from "./notifications.js";
import { handleReviewQueue, type ReviewQueueItem } from "./review.js";
import { toTaskViews, type TaskActor, type TaskView } from "./tasks.js";

const MENTION_KINDS = ["mention"];

export interface ForMeDraft {
	collection: string;
	collectionLabel: string;
	id: string;
	locale: string | null;
	title: string;
	updatedAt: string;
}

/** What needs the person's attention on one site. */
export interface ForMeSite {
	tasks: { items: TaskView[]; total: number; overdue: number };
	mentions: { items: NotificationView[]; total: number };
	/** Null when the site doesn't review entries before publishing. */
	reviews: { items: ReviewQueueItem[]; total: number } | null;
	drafts: { items: ForMeDraft[]; total: number };
}

export interface ForMeOptions {
	/** Items per section. */
	limit: number;
	/** Which of the person's tasks to list: open ones (the default), or done ones, the latest first. */
	tasks?: "open" | "done";
	now?: Date;
}

/** A section that reads a table an older site may not have yet comes back empty. */
async function orEmpty<T>(empty: T, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (isMissingTableError(error)) return empty;
		throw error;
	}
}

async function myTasks(
	db: Kysely<Database>,
	actor: TaskActor,
	options: { limit: number; status: "open" | "done" },
	now: Date,
) {
	const repo = new TaskRepository(db);
	const filter = { status: options.status, assigneeId: actor.id };
	const [page, total, overdue] = await Promise.all([
		repo.list(filter, {
			order: options.status === "open" ? "due" : "recent",
			limit: options.limit,
		}),
		repo.count(filter),
		repo.count({ status: "open", assigneeId: actor.id, dueBefore: calendarDate(now) }),
	]);
	return { items: await toTaskViews(db, actor, page.items, now), total, overdue };
}

async function myMentions(db: Kysely<Database>, userId: string, limit: number) {
	const repo = new NotificationRepository(db);
	const [page, total] = await Promise.all([
		repo.listForUser(userId, { unreadOnly: true, kinds: MENTION_KINDS, limit }),
		repo.countUnread(userId, MENTION_KINDS),
	]);
	const actors = await actorsById(
		db,
		page.items.flatMap((item) => (item.actorId ? [item.actorId] : [])),
	);
	const items = page.items.map(({ actorId, ...item }) => ({
		...item,
		actor: actorId ? (actors.get(actorId) ?? null) : null,
	}));
	return { items, total };
}

interface DraftRow {
	id: string;
	updated_at: string;
}

/** The person's own drafts, most recently saved first, across every collection. */
async function myDrafts(db: Kysely<Database>, userId: string, limit: number) {
	const collections = await collectionTitleInfo(db);
	const perCollection = await Promise.all(
		collections.map(async (col) => {
			validateIdentifier(col.slug, "collection");
			const table = sql.ref(`ec_${col.slug}`);
			const [{ rows }, { rows: counted }] = await Promise.all([
				sql<DraftRow>`
					SELECT id, updated_at FROM ${table}
					WHERE author_id = ${userId} AND status = 'draft' AND deleted_at IS NULL
					ORDER BY updated_at DESC, id DESC
					LIMIT ${limit}
				`.execute(db),
				sql<{ count: number | string }>`
					SELECT COUNT(*) AS count FROM ${table}
					WHERE author_id = ${userId} AND status = 'draft' AND deleted_at IS NULL
				`.execute(db),
			]);
			return {
				rows: rows.map((row) => ({ collection: col.slug, id: row.id, updatedAt: row.updated_at })),
				count: Number(counted[0]?.count ?? 0),
			};
		}),
	);
	const newest = perCollection
		.flatMap((part) => part.rows)
		.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
		.slice(0, limit);
	const entries = await describeEntries(db, newest, collections);
	const items: ForMeDraft[] = [];
	for (const row of newest) {
		const entry = entries.get(entryKey(row.collection, row.id));
		if (!entry) continue;
		items.push({
			collection: row.collection,
			collectionLabel: entry.collectionLabel,
			id: row.id,
			locale: entry.locale,
			title: entry.title,
			updatedAt: row.updatedAt,
		});
	}
	return { items, total: perCollection.reduce((sum, part) => sum + part.count, 0) };
}

/** What needs `actor`'s attention on this site. */
export async function forMeOnSite(
	db: Kysely<Database>,
	actor: TaskActor,
	options: ForMeOptions,
): Promise<ForMeSite> {
	const now = options.now ?? new Date();
	const [tasks, mentions, reviews, drafts] = await Promise.all([
		orEmpty({ items: [], total: 0, overdue: 0 }, () =>
			myTasks(db, actor, { limit: options.limit, status: options.tasks ?? "open" }, now),
		),
		orEmpty({ items: [], total: 0 }, () => myMentions(db, actor.id, options.limit)),
		handleReviewQueue(db, actor, { limit: options.limit }),
		myDrafts(db, actor.id, options.limit),
	]);
	return {
		tasks,
		mentions,
		reviews:
			reviews.success && reviews.data.required > 0
				? { items: reviews.data.items, total: reviews.data.items.length }
				: null,
		drafts,
	};
}

export async function handleForMe(
	db: Kysely<Database>,
	actor: TaskActor,
	options: ForMeOptions,
): Promise<ApiResult<ForMeSite>> {
	try {
		return { success: true, data: await forMeOnSite(db, actor, options) };
	} catch (error) {
		console.error("[for-me] reading the inbox failed:", error);
		return {
			success: false,
			error: { code: ErrorCode.TASK_ERROR, message: "Failed to load your inbox" },
		};
	}
}

export interface ForMeSiteRef {
	id: string;
	name: string;
	orgId: string;
	orgName: string;
}

export type ForMeAcrossSites = Array<
	{ site: ForMeSiteRef } & (
		| { data: ForMeSite; error?: undefined }
		| { data?: undefined; error: true }
	)
>;

/**
 * What needs the person's attention on every active site they belong to with
 * at least Contributor, read from each site's own database. Sites they don't
 * belong to are never opened.
 */
export async function handleForMeAcrossSites(
	ctx: Pick<MultiSiteHandlerContext, "controlPlane" | "siteDatabase">,
	actor: MultiSiteActor,
	options: ForMeOptions,
): Promise<ApiResult<{ sites: ForMeAcrossSites }>> {
	try {
		const sites = (await listSitesForUser(ctx.controlPlane, actor.id)).filter(
			(site) => site.role >= editorialMinRole(),
		);
		const results = await Promise.all(
			sites.map(async (site) => {
				const ref = { id: site.id, name: site.name, orgId: site.orgId, orgName: site.orgName };
				try {
					const db = await ctx.siteDatabase(site.id);
					if (!db) return { site: ref, error: true as const };
					const data = await forMeOnSite(db, { id: actor.id, role: site.role }, options);
					return { site: ref, data };
				} catch (error) {
					console.error(`[for-me] reading site ${site.id} failed:`, error);
					return { site: ref, error: true as const };
				}
			}),
		);
		return { success: true, data: { sites: results } };
	} catch (error) {
		console.error("[for-me] reading the inbox across sites failed:", error);
		return {
			success: false,
			error: { code: "MULTISITE_ERROR", message: "Failed to load your inbox" },
		};
	}
}
