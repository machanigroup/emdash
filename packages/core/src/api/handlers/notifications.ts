import type { Kysely } from "kysely";

import { InvalidCursorError } from "../../database/repositories/types.js";
import type { Database } from "../../database/types.js";
import { NotificationRepository, type Notification } from "../../notifications/repository.js";
import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import { ErrorCode } from "../errors.js";
import type { NotificationsReadBody } from "../schemas/notifications.js";
import type { ApiResult } from "../types.js";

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
