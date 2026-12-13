import type { Kysely, Selectable } from "kysely";
import { monotonicFactory } from "ulidx";

import { decodeCursor, encodeCursor, type FindManyResult } from "../database/repositories/types.js";
import type { Database, NotificationTable } from "../database/types.js";
import { chunks, SQL_BATCH_SIZE } from "../utils/chunks.js";

const ulid = monotonicFactory();

/** Kinds EmDash writes. Other features add their own, such as tasks. */
export type NotificationKind =
	| "mention"
	| "reply"
	| "review_requested"
	| "review_approved"
	| "review_changes_requested"
	| (string & {});

export interface NotificationInput {
	/** The person the notification is for. */
	userId: string;
	kind: NotificationKind;
	/** Who caused it, or null for the system. */
	actorId: string | null;
	/** The entry it is about, when there is one. `entryId` is the per-locale row ID. */
	collection?: string | null;
	entryId?: string | null;
	threadId?: string | null;
	commentId?: string | null;
	/** A short title, such as the entry's title when the notification is written. */
	subject: string;
	excerpt?: string | null;
	/** Anything else the kind needs to render or link, stored as JSON. */
	data?: Record<string, unknown> | null;
}

export interface Notification {
	id: string;
	kind: NotificationKind;
	actorId: string | null;
	collection: string | null;
	entryId: string | null;
	threadId: string | null;
	commentId: string | null;
	subject: string;
	excerpt: string | null;
	data: Record<string, unknown> | null;
	createdAt: string;
	readAt: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseData(value: string | null): Record<string, unknown> | null {
	if (!value) return null;
	try {
		const parsed: unknown = JSON.parse(value);
		return isRecord(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function toNotification(row: Selectable<NotificationTable>): Notification {
	return {
		id: row.id,
		kind: row.kind,
		actorId: row.actor_id,
		collection: row.collection,
		entryId: row.entry_id,
		threadId: row.thread_id,
		commentId: row.comment_id,
		subject: row.subject,
		excerpt: row.excerpt,
		data: parseData(row.data),
		createdAt: row.created_at,
		readAt: row.read_at,
	};
}

export class NotificationRepository {
	constructor(private db: Kysely<Database>) {}

	/** Writes one notification per input. Returns their IDs, in order. */
	async create(inputs: NotificationInput[], now = new Date().toISOString()): Promise<string[]> {
		const rows = inputs.map((input) => ({
			id: ulid(),
			user_id: input.userId,
			kind: input.kind,
			actor_id: input.actorId,
			collection: input.collection ?? null,
			entry_id: input.entryId ?? null,
			thread_id: input.threadId ?? null,
			comment_id: input.commentId ?? null,
			subject: input.subject,
			excerpt: input.excerpt ?? null,
			data: input.data ? JSON.stringify(input.data) : null,
			created_at: now,
			read_at: null,
		}));
		for (const batch of chunks(rows, Math.max(1, Math.floor(SQL_BATCH_SIZE / 13)))) {
			// oxlint-disable-next-line no-await-in-loop -- batches keep each insert under the bound-parameter limit
			await this.db.insertInto("_emdash_notifications").values(batch).execute();
		}
		return rows.map((row) => row.id);
	}

	/** One page of a person's notifications, newest first. */
	async listForUser(
		userId: string,
		options: { unreadOnly?: boolean; kinds?: NotificationKind[]; limit: number; cursor?: string },
	): Promise<FindManyResult<Notification>> {
		let page = this.db
			.selectFrom("_emdash_notifications")
			.selectAll()
			.where("user_id", "=", userId);
		if (options.unreadOnly) page = page.where("read_at", "is", null);
		if (options.kinds) page = page.where("kind", "in", options.kinds);
		if (options.cursor) {
			const { orderValue, id } = decodeCursor(options.cursor);
			page = page.where((eb) =>
				eb.or([
					eb("created_at", "<", orderValue),
					eb.and([eb("created_at", "=", orderValue), eb("id", "<", id)]),
				]),
			);
		}
		const rows = await page
			.orderBy("created_at", "desc")
			.orderBy("id", "desc")
			.limit(options.limit + 1)
			.execute();
		const items = rows.map(toNotification);
		if (items.length <= options.limit) return { items };
		items.length = options.limit;
		const last = items.at(-1)!;
		return { items, nextCursor: encodeCursor(last.createdAt, last.id) };
	}

	async countUnread(userId: string, kinds?: NotificationKind[]): Promise<number> {
		let query = this.db
			.selectFrom("_emdash_notifications")
			.select((eb) => eb.fn.countAll<number | string>().as("count"))
			.where("user_id", "=", userId)
			.where("read_at", "is", null);
		if (kinds) query = query.where("kind", "in", kinds);
		const row = await query.executeTakeFirst();
		return Number(row?.count ?? 0);
	}

	/**
	 * Marks the person's notifications read: those with `ids`, or every unread
	 * one when `ids` is omitted. Returns how many changed.
	 */
	async markRead(userId: string, ids: string[] | undefined, now: string): Promise<number> {
		if (ids && ids.length === 0) return 0;
		let changed = 0;
		const batches = ids ? chunks(ids, SQL_BATCH_SIZE) : [undefined];
		for (const batch of batches) {
			let update = this.db
				.updateTable("_emdash_notifications")
				.set({ read_at: now })
				.where("user_id", "=", userId)
				.where("read_at", "is", null);
			if (batch) update = update.where("id", "in", batch);
			// oxlint-disable-next-line no-await-in-loop -- batches keep each update under the bound-parameter limit
			const result = await update.executeTakeFirst();
			changed += Number(result.numUpdatedRows ?? 0);
		}
		return changed;
	}

	/** Marks the person's notifications about one thread read, as opening it does. */
	async markThreadRead(userId: string, threadId: string, now: string): Promise<number> {
		const result = await this.db
			.updateTable("_emdash_notifications")
			.set({ read_at: now })
			.where("user_id", "=", userId)
			.where("thread_id", "=", threadId)
			.where("read_at", "is", null)
			.executeTakeFirst();
		return Number(result.numUpdatedRows ?? 0);
	}

	/** Removes notifications about a thread, or about one comment on it. */
	async deleteForThread(threadId: string, commentId?: string): Promise<void> {
		let query = this.db.deleteFrom("_emdash_notifications").where("thread_id", "=", threadId);
		if (commentId !== undefined) query = query.where("comment_id", "=", commentId);
		await query.execute();
	}

	/** Removes notifications about an entry, as deleting it for good does. */
	async deleteForEntry(collection: string, entryId: string): Promise<void> {
		await this.db
			.deleteFrom("_emdash_notifications")
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.execute();
	}
}
