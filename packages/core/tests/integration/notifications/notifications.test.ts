import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { handleContentPermanentDelete } from "../../../src/api/handlers/content.js";
import {
	handleEditorialCommentCreate,
	handleEditorialCommentDelete,
	handleEditorialThreadCreate,
	handleEditorialThreadDelete,
	type EditorialActor,
	type EditorialEntryRef,
} from "../../../src/api/handlers/editorial-comments.js";
import {
	handleNotificationList,
	handleNotificationsRead,
	handleNotificationUnreadCount,
} from "../../../src/api/handlers/notifications.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { Database } from "../../../src/database/types.js";
import {
	deliverEditorialCommentNotifications,
	editorialThreadLink,
	type EditorialCommentCreated,
} from "../../../src/editorial/notifications.js";
import type { EmailSender, SiteServices } from "../../../src/multisite/site-services.js";
import { NotificationRepository } from "../../../src/notifications/repository.js";
import type { EmailMessage } from "../../../src/plugins/types.js";
import {
	describeEachDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const ADA: EditorialActor = { id: "user-ada", role: Role.CONTRIBUTOR };
const GRACE: EditorialActor = { id: "user-grace", role: Role.EDITOR };
const LIN: EditorialActor = { id: "user-lin", role: Role.AUTHOR };
const ANCHOR = { type: "entry" } as const;

function expectData<T>(
	result: { success: true; data: T } | { success: false; error: { code: string } },
): T {
	if (!result.success) throw new Error(`Expected success, got ${result.error.code}`);
	return result.data;
}

function capture(): { send: EmailSender; sent: { message: EmailMessage; source: string }[] } {
	const sent: { message: EmailMessage; source: string }[] = [];
	return {
		sent,
		send: vi.fn(async (message: EmailMessage, source: string) => {
			sent.push({ message, source });
		}),
	};
}

describeEachDialect("notifications inbox", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<Database>;
	let entry: EditorialEntryRef;

	const deliver = (created: EditorialCommentCreated, email: EmailSender | null = null) =>
		deliverEditorialCommentNotifications(
			db,
			{ email, adminBaseUrl: async () => "https://example.com/_emdash" },
			created,
		);

	beforeEach(async () => {
		ctx = await setupForDialectWithCollections(dialect);
		db = ctx.db;
		await db
			.insertInto("users")
			.values(
				[
					{ actor: ADA, name: "Ada Lovelace" },
					{ actor: GRACE, name: "Grace Hopper" },
					{ actor: LIN, name: "Lin" },
				].map(({ actor, name }) => ({
					id: actor.id,
					email: `${actor.id}@example.com`,
					name,
					role: actor.role,
					email_verified: 1,
					disabled: 0,
				})),
			)
			.execute();
		const item = await new ContentRepository(db).create({
			type: "post",
			data: { title: "Launch post" },
			authorId: LIN.id,
		});
		entry = { collection: "post", id: item.id };
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function startThread(body: string) {
		let created: EditorialCommentCreated | undefined;
		const thread = expectData(
			await handleEditorialThreadCreate(db, ADA, entry, { anchor: ANCHOR, body }, (value) => {
				created = value;
			}),
		);
		return { thread, created: created! };
	}

	async function reply(actor: EditorialActor, threadId: string, body: string) {
		let created: EditorialCommentCreated | undefined;
		const thread = expectData(
			await handleEditorialCommentCreate(db, actor, entry, threadId, { body }, (value) => {
				created = value;
			}),
		);
		return { thread, created: created! };
	}

	it("puts a mention in the mentioned person's inbox, and a reply in the thread starter's", async () => {
		const { thread, created } = await startThread(`<@${GRACE.id}> can you check the intro?`);
		expect(await deliver(created)).toEqual({ notified: 1, emailed: 0 });

		const grace = expectData(
			await handleNotificationList(db, GRACE.id, { status: "all", limit: 50 }),
		);
		expect(grace.unreadCount).toBe(1);
		expect(grace.items).toEqual([
			expect.objectContaining({
				kind: "mention",
				actor: { id: ADA.id, name: "Ada Lovelace", avatarUrl: null },
				collection: "post",
				entryId: entry.id,
				threadId: thread.id,
				commentId: thread.comments[0]!.id,
				subject: "Launch post",
				excerpt: "@Grace Hopper can you check the intro?",
				readAt: null,
			}),
		]);

		const answered = await reply(GRACE, thread.id, "Done, it reads well now.");
		await deliver(answered.created);
		const ada = expectData(
			await handleNotificationList(db, ADA.id, { status: "unread", limit: 50 }),
		);
		expect(ada.items.map((item) => [item.kind, item.actor?.id, item.excerpt])).toEqual([
			["reply", GRACE.id, "Done, it reads well now."],
		]);
		// The author of a comment is never notified about it.
		expect(expectData(await handleNotificationUnreadCount(db, GRACE.id)).count).toBe(1);
	});

	it("emails the same people with a link that opens the thread", async () => {
		const { thread, created } = await startThread(`<@${GRACE.id}> please look`);
		const { send, sent } = capture();
		expect(await deliver(created, send)).toEqual({ notified: 1, emailed: 1 });
		expect(sent[0]!.source).toBe("emdash-editorial");
		expect(sent[0]!.message.text).toContain(
			`https://example.com/_emdash/admin/content/post/${entry.id}?thread=${thread.id}`,
		);
	});

	it("lists newest first, pages with a cursor, and marks read by ID, thread or all", async () => {
		const repo = new NotificationRepository(db);
		const base = { userId: GRACE.id, kind: "reply", actorId: ADA.id, subject: "Launch post" };
		await repo.create([{ ...base, threadId: "t-1" }], "2026-01-01T00:00:00.000Z");
		await repo.create([{ ...base, threadId: "t-2" }], "2026-01-02T00:00:00.000Z");
		await repo.create([{ ...base, threadId: "t-2" }], "2026-01-03T00:00:00.000Z");
		await repo.create([{ ...base, userId: ADA.id, threadId: "t-2" }], "2026-01-04T00:00:00.000Z");

		const first = expectData(
			await handleNotificationList(db, GRACE.id, { status: "all", limit: 2 }),
		);
		expect(first.items.map((item) => item.createdAt)).toEqual([
			"2026-01-03T00:00:00.000Z",
			"2026-01-02T00:00:00.000Z",
		]);
		expect(first.unreadCount).toBe(3);
		const second = expectData(
			await handleNotificationList(db, GRACE.id, {
				status: "all",
				limit: 2,
				cursor: first.nextCursor,
			}),
		);
		expect(second.items.map((item) => item.threadId)).toEqual(["t-1"]);
		expect(second.nextCursor).toBeUndefined();

		expect(expectData(await handleNotificationsRead(db, GRACE.id, { threadId: "t-2" }))).toEqual({
			updated: 2,
			unreadCount: 1,
		});
		// Someone else's notification can't be marked read, even by its ID.
		const adas = expectData(await handleNotificationList(db, ADA.id, { status: "all", limit: 5 }));
		expect(
			expectData(await handleNotificationsRead(db, GRACE.id, { ids: [adas.items[0]!.id] })),
		).toEqual({ updated: 0, unreadCount: 1 });
		expect(expectData(await handleNotificationsRead(db, GRACE.id, { all: true }))).toEqual({
			updated: 1,
			unreadCount: 0,
		});
		expect(expectData(await handleNotificationUnreadCount(db, ADA.id)).count).toBe(1);
	});

	it("rejects a malformed cursor", async () => {
		const result = await handleNotificationList(db, GRACE.id, {
			status: "all",
			limit: 5,
			cursor: "not-a-cursor",
		});
		expect(result).toMatchObject({ success: false, error: { code: "INVALID_CURSOR" } });
	});

	it("drops notifications about a deleted comment, a deleted thread, and an entry deleted for good", async () => {
		const { thread, created } = await startThread(`<@${GRACE.id}> first`);
		await deliver(created);
		const second = await reply(ADA, thread.id, `<@${GRACE.id}> second`);
		await deliver(second.created);
		const count = async () =>
			expectData(await handleNotificationList(db, GRACE.id, { status: "all", limit: 50 })).items
				.length;
		expect(await count()).toBe(2);

		expectData(
			await handleEditorialCommentDelete(db, ADA, entry, thread.id, second.created.commentId),
		);
		expect(await count()).toBe(1);
		expectData(await handleEditorialThreadDelete(db, ADA, entry, thread.id));
		expect(await count()).toBe(0);

		const another = await startThread(`<@${GRACE.id}> third`);
		await deliver(another.created);
		expect(await count()).toBe(1);
		await new ContentRepository(db).delete("post", entry.id);
		expectData(await handleContentPermanentDelete(db, "post", entry.id));
		expect(await count()).toBe(0);
	});

	it("falls back to the multi-site main site's email and links through the admin host", async () => {
		const { thread, created } = await startThread(`<@${GRACE.id}> please look`);
		const { send, sent } = capture();
		const site: SiteServices = {
			siteId: "site-tresa",
			adminUrl: "https://cms.example.com",
			searchMembers: async () => [],
			refreshAccounts: async (_db, ids) => new Map(Array.from(ids, (id) => [id, Role.EDITOR])),
			fallbackEmail: async () => send,
		};
		const result = await deliverEditorialCommentNotifications(
			db,
			{ email: null, adminBaseUrl: async () => "https://tresa.example/_emdash", site },
			created,
		);
		expect(result).toEqual({ notified: 1, emailed: 1 });
		expect(sent[0]!.message.text).toContain(
			editorialThreadLink({ adminUrl: "https://cms.example.com", siteId: "site-tresa" }, thread),
		);
		expect(
			editorialThreadLink({ adminUrl: "https://cms.example.com", siteId: "site-tresa" }, thread),
		).toBe(
			`https://cms.example.com/_emdash/admin/content/post/${entry.id}?site=site-tresa&thread=${thread.id}`,
		);
	});
});
