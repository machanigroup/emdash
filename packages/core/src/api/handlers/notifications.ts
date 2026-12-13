import type { Kysely } from "kysely";

import { InvalidCursorError } from "../../database/repositories/types.js";
import type { Database } from "../../database/types.js";
import { listSitesForUser } from "../../multisite/repository.js";
import { NotificationRepository, type Notification } from "../../notifications/repository.js";
import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import { editorialMinRole } from "../authorize.js";
import { ErrorCode } from "../errors.js";
import type { NotificationsReadBody } from "../schemas/notifications.js";
import type { ApiResult } from "../types.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";

export interface NotificationActor {
	id: string;
	name: string | null;
	avatarUrl: string | null;
}

export interface NotificationView extends Omit<Notification, "actorId"> {
	actor: NotificationActor | null;
}

export async function actorsById(
	db: Kysely<Database>,
	ids: Iterable<string>,
): Promise<Map<string, NotificationActor>> {
	const actors = new Map<string, NotificationActor>();
	for (const batch of chunks([...new Set(ids)], SQL_BATCH_SIZE)) {
		// oxlint-disable-next-line no-await-in-loop -- batches keep each query under the bound-parameter limit
		const rows = await db
			.selectFrom("users")
			.select(["id", "name", "avatar_url"])
			.where("id", "in", batch)
			.execute();
		for (const row of rows) {
			actors.set(row.id, { id: row.id, name: row.name, avatarUrl: row.avatar_url });
		}
	}
	return actors;
}

function failure(label: string, error: unknown): ApiResult<never> {
	if (error instanceof InvalidCursorError) {
		return { success: false, error: { code: ErrorCode.INVALID_CURSOR, message: error.message } };
	}
	console.error(`[notifications] ${label} failed:`, error);
	return {
		success: false,
		error: { code: ErrorCode.NOTIFICATION_ERROR, message: `Failed to ${label}` },
	};
}

/** One page of the caller's notifications, newest first, with their unread count. */
export async function handleNotificationList(
	db: Kysely<Database>,
	userId: string,
	options: { status: "unread" | "all"; limit: number; cursor?: string },
): Promise<ApiResult<{ items: NotificationView[]; nextCursor?: string; unreadCount: number }>> {
	try {
		const repo = new NotificationRepository(db);
		const page = await repo.listForUser(userId, {
			unreadOnly: options.status === "unread",
			limit: options.limit,
			cursor: options.cursor,
		});
		const actors = await actorsById(
			db,
			page.items.flatMap((item) => (item.actorId ? [item.actorId] : [])),
		);
		const items = page.items.map(({ actorId, ...item }) => ({
			...item,
			actor: actorId ? (actors.get(actorId) ?? null) : null,
		}));
		return {
			success: true,
			data: {
				items,
				...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
				unreadCount: await repo.countUnread(userId),
			},
		};
	} catch (error) {
		return failure("list notifications", error);
	}
}

export async function handleNotificationUnreadCount(
	db: Kysely<Database>,
	userId: string,
): Promise<ApiResult<{ count: number }>> {
	try {
		return {
			success: true,
			data: { count: await new NotificationRepository(db).countUnread(userId) },
		};
	} catch (error) {
		return failure("count unread notifications", error);
	}
}

/** Marks some or all of the caller's notifications read. */
export async function handleNotificationsRead(
	db: Kysely<Database>,
	userId: string,
	input: NotificationsReadBody,
): Promise<ApiResult<{ updated: number; unreadCount: number }>> {
	try {
		const repo = new NotificationRepository(db);
		const now = new Date().toISOString();
		const updated =
			"threadId" in input
				? await repo.markThreadRead(userId, input.threadId, now)
				: await repo.markRead(userId, "ids" in input ? input.ids : undefined, now);
		return { success: true, data: { updated, unreadCount: await repo.countUnread(userId) } };
	} catch (error) {
		return failure("mark notifications read", error);
	}
}

export interface NotificationSiteRef {
	id: string;
	name: string;
	orgId: string;
	orgName: string;
}

export interface NotificationPage {
	items: NotificationView[];
	unreadCount: number;
}

export type NotificationsAcrossSites = Array<
	{ site: NotificationSiteRef } & (
		| { data: NotificationPage; error?: undefined }
		| { data?: undefined; error: true }
	)
>;

/**
 * The person's latest notifications on every active site where they have
 * editorial access, read from each site's own database, so a client needs one
 * request instead of one per site. Sites they don't belong to are never opened.
 */
export async function handleNotificationsAcrossSites(
	ctx: Pick<MultiSiteHandlerContext, "controlPlane" | "siteDatabase">,
	actor: MultiSiteActor,
	options: { status: "unread" | "all"; limit: number },
): Promise<ApiResult<{ sites: NotificationsAcrossSites }>> {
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
					const page = await handleNotificationList(db, actor.id, options);
					if (!page.success) return { site: ref, error: true as const };
					return {
						site: ref,
						data: { items: page.data.items, unreadCount: page.data.unreadCount },
					};
				} catch (error) {
					console.error(`[notifications] reading site ${site.id} failed:`, error);
					return { site: ref, error: true as const };
				}
			}),
		);
		return { success: true, data: { sites: results } };
	} catch (error) {
		console.error("[notifications] reading notifications across sites failed:", error);
		return {
			success: false,
			error: { code: "MULTISITE_ERROR", message: "Failed to load your notifications" },
		};
	}
}
