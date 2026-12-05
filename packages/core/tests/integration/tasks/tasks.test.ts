import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleContentPermanentDelete } from "../../../src/api/handlers/content.js";
import { handleForMe } from "../../../src/api/handlers/for-me.js";
import {
	handleTaskCreate,
	handleTaskDelete,
	handleTaskList,
	handleTaskSummary,
	handleTaskUpdate,
	type TaskActor,
} from "../../../src/api/handlers/tasks.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { Database } from "../../../src/database/types.js";
import type { EmailSender } from "../../../src/multisite/site-services.js";
import { NotificationRepository } from "../../../src/notifications/repository.js";
import type { EmailMessage } from "../../../src/plugins/types.js";
import {
	buildTaskEmail,
	deliverTaskNotifications,
	sendTaskReminders,
	taskLink,
} from "../../../src/tasks/notifications.js";
import {
	describeEachDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const ADA: TaskActor = { id: "user-ada", role: Role.EDITOR };
const GRACE: TaskActor = { id: "user-grace", role: Role.CONTRIBUTOR };
const LIN: TaskActor = { id: "user-lin", role: Role.AUTHOR };
const SAM: TaskActor = { id: "user-sam", role: Role.SUBSCRIBER };

const NOW = new Date("2026-12-05T09:00:00.000Z");
const LINK = { adminBaseUrl: "https://example.com/_emdash" };

function expectData<T>(
	result: { success: true; data: T } | { success: false; error: { code: string } },
): T {
	if (!result.success) throw new Error(`Expected success, got ${result.error.code}`);
	return result.data;
}

function capture(): { send: EmailSender; sent: EmailMessage[] } {
	const sent: EmailMessage[] = [];
	return {
		sent,
		send: vi.fn(async (message: EmailMessage) => {
			sent.push(message);
		}),
	};
}

describe("task emails", () => {
	it("links to the For me page on the site's admin, or on the admin host with the site named", () => {
		expect(taskLink(LINK, "t1")).toBe("https://example.com/_emdash/admin/for-me?task=t1");
		expect(taskLink({ adminUrl: "https://cms.example.com", siteId: "s1" }, "t1")).toBe(
			"https://cms.example.com/_emdash/admin/for-me?site=s1&task=t1",
		);
	});

	it("escapes the title and note in HTML and keeps the subject on one line", () => {
		const email = buildTaskEmail({
			to: "a@example.com",
			kind: "task_assigned",
			actorName: "Ada",
			title: "Fix <b>\nhero</b>",
			dueDate: "2026-12-06",
			description: "<script>x</script>",
			link: "https://example.com/t",
		});
		expect(email.subject).not.toContain("\n");
		expect(email.html).not.toContain("<script>");
		expect(email.html).toContain("&lt;script&gt;");
		expect(email.text).toContain("due 2026-12-06");
	});
});

describeEachDialect("tasks", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<Database>;
	let entryId: string;

	beforeEach(async () => {
		ctx = await setupForDialectWithCollections(dialect);
		db = ctx.db;
		await db
			.insertInto("users")
			.values(
				[
					{ actor: ADA, name: "Ada Lovelace" },
					{ actor: GRACE, name: "Grace Hopper" },
					{ actor: LIN, name: "Lin Chen" },
					{ actor: SAM, name: "Sam Subscriber" },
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
			data: { title: "Spring offers" },
			authorId: LIN.id,
		});
		entryId = item.id;
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	const create = (actor: TaskActor, body: Parameters<typeof handleTaskCreate>[2]) =>
		handleTaskCreate(db, actor, body, { now: NOW });

	it("creates a task about an entry, and the assignment is an event for the assignee", async () => {
		const { result, events } = await create(ADA, {
			title: "Rewrite the intro",
			description: "Shorter, please",
			assigneeId: GRACE.id,
			dueDate: "2026-12-06",
			entry: { collection: "post", id: entryId },
		});
		const { task } = expectData(result);
		expect(task).toMatchObject({
			title: "Rewrite the intro",
			status: "open",
			dueDate: "2026-12-06",
			overdue: false,
			assignee: { id: GRACE.id, name: "Grace Hopper" },
			createdBy: { id: ADA.id },
			entry: { collection: "post", id: entryId, title: "Spring offers", collectionLabel: "Posts" },
			can: { edit: true, delete: true },
		});
		expect(events.map((event) => [event.kind, event.task.assigneeId])).toEqual([
			["task_assigned", GRACE.id],
		]);
	});

	it("refuses an assignee who can't work on content, and a missing entry", async () => {
		const subscriber = await create(ADA, { title: "Nope", assigneeId: SAM.id });
		expect(subscriber.result.success).toBe(false);
		expect(!subscriber.result.success && subscriber.result.error.code).toBe(
			"TASK_ASSIGNEE_INVALID",
		);
		const missing = await create(ADA, { title: "Nope", entry: { collection: "post", id: "nope" } });
		expect(!missing.result.success && missing.result.error.code).toBe("NOT_FOUND");
		expect(await db.selectFrom("_emdash_tasks").select("id").execute()).toHaveLength(0);
	});

	it("lists mine, overdue first, and keeps done tasks out of the default view", async () => {
		const later = expectData(
			(await create(ADA, { title: "Later", assigneeId: GRACE.id, dueDate: "2026-12-20" })).result,
		).task;
		const late = expectData(
			(await create(ADA, { title: "Late", assigneeId: GRACE.id, dueDate: "2026-12-01" })).result,
		).task;
		const undated = expectData(
			(await create(ADA, { title: "Undated", assigneeId: GRACE.id })).result,
		).task;
		await create(ADA, { title: "Lin's", assigneeId: LIN.id });
		const done = expectData(
			(await create(ADA, { title: "Done", assigneeId: GRACE.id })).result,
		).task;
		expectData(
			(await handleTaskUpdate(db, GRACE, done.id, { status: "done" }, { now: NOW })).result,
		);

		const mine = expectData(
			await handleTaskList(
				db,
				GRACE,
				{ status: "open", assignee: "me", order: "due", limit: 50 },
				{ now: NOW },
			),
		);
		expect(mine.items.map((task) => task.title)).toEqual(["Late", "Later", "Undated"]);
		expect(mine.total).toBe(3);
		expect(mine.items[0]!.overdue).toBe(true);

		const overdue = expectData(
			await handleTaskList(
				db,
				GRACE,
				{ status: "open", assignee: "me", overdue: true, order: "due", limit: 50 },
				{ now: NOW },
			),
		);
		expect(overdue.items.map((task) => task.id)).toEqual([late.id]);

		const doneList = expectData(
			await handleTaskList(
				db,
				GRACE,
				{ status: "done", assignee: "me", order: "due", limit: 50 },
				{ now: NOW },
			),
		);
		expect(doneList.items.map((task) => [task.title, task.completedBy?.id])).toEqual([
			["Done", GRACE.id],
		]);

		const firstPage = expectData(
			await handleTaskList(
				db,
				GRACE,
				{ status: "open", assignee: "me", order: "due", limit: 2 },
				{ now: NOW },
			),
		);
		expect(firstPage.items.map((task) => task.id)).toEqual([late.id, later.id]);
		const secondPage = expectData(
			await handleTaskList(
				db,
				GRACE,
				{ status: "open", assignee: "me", order: "due", limit: 2, cursor: firstPage.nextCursor },
				{ now: NOW },
			),
		);
		expect(secondPage.items.map((task) => task.id)).toEqual([undated.id]);
		expect(secondPage.nextCursor).toBeUndefined();
	});

	it("lets the creator, the assignee and Editors change a task, and only the creator and Editors delete it", async () => {
		const { task } = expectData(
			(await create(GRACE, { title: "Grace's", assigneeId: LIN.id })).result,
		);
		const other: TaskActor = { id: "user-other", role: Role.AUTHOR };

		const byStranger = await handleTaskUpdate(db, other, task.id, { title: "x" });
		expect(!byStranger.result.success && byStranger.result.error.code).toBe("FORBIDDEN");
		expect((await handleTaskUpdate(db, LIN, task.id, { title: "By Lin" })).result.success).toBe(
			true,
		);
		expect((await handleTaskUpdate(db, ADA, task.id, { title: "By Ada" })).result.success).toBe(
			true,
		);

		const byAssignee = await handleTaskDelete(db, LIN, task.id);
		expect(!byAssignee.success && byAssignee.error.code).toBe("FORBIDDEN");
		expectData(await handleTaskDelete(db, GRACE, task.id));
	});

	it("tells the assignee about a reassignment and the creator about completion, never the actor", async () => {
		const { task } = expectData(
			(await create(ADA, { title: "Hero image", assigneeId: GRACE.id })).result,
		);
		const reassigned = await handleTaskUpdate(db, ADA, task.id, { assigneeId: LIN.id });
		expect(reassigned.events.map((event) => event.kind)).toEqual(["task_assigned"]);
		const completed = await handleTaskUpdate(db, LIN, task.id, { status: "done" });
		expect(completed.events.map((event) => event.kind)).toEqual(["task_completed"]);

		const { send, sent } = capture();
		const delivered = await deliverTaskNotifications(db, { email: send, link: LINK }, [
			...reassigned.events,
			...completed.events,
		]);
		expect(delivered).toEqual({ notified: 2, emailed: 2 });
		expect(sent.map((message) => [message.to, message.subject])).toEqual([
			["user-lin@example.com", 'New task: "Hero image"'],
			["user-ada@example.com", 'Done: "Hero image"'],
		]);
		const lin = await new NotificationRepository(db).listForUser(LIN.id, { limit: 10 });
		expect(lin.items.map((item) => [item.kind, item.data])).toEqual([
			["task_assigned", { taskId: task.id, dueDate: null }],
		]);

		const ownWork = await handleTaskUpdate(db, ADA, task.id, { status: "open" });
		const closedByCreator = await handleTaskUpdate(db, ADA, task.id, { status: "done" });
		expect(ownWork.events).toEqual([]);
		expect(
			await deliverTaskNotifications(db, { email: send, link: LINK }, closedByCreator.events),
		).toEqual({ notified: 0, emailed: 0 });
	});

	it("sends each due-tomorrow and overdue reminder once, and again after the due date moves", async () => {
		const tomorrow = expectData(
			(await create(ADA, { title: "Tomorrow", assigneeId: GRACE.id, dueDate: "2026-12-06" }))
				.result,
		).task;
		const late = expectData(
			(await create(ADA, { title: "Late", assigneeId: GRACE.id, dueDate: "2026-12-03" })).result,
		).task;
		await create(ADA, { title: "Next week", assigneeId: GRACE.id, dueDate: "2026-12-12" });
		await create(ADA, { title: "Nobody's", dueDate: "2026-12-03" });

		const { send, sent } = capture();
		expect(await sendTaskReminders(db, { email: send, link: LINK }, NOW)).toBe(2);
		expect(sent.map((message) => message.subject).toSorted()).toEqual([
			'Due tomorrow: "Tomorrow"',
			'Overdue: "Late"',
		]);
		expect(await sendTaskReminders(db, { email: send, link: LINK }, NOW)).toBe(0);

		await handleTaskUpdate(db, ADA, late.id, { dueDate: "2026-12-06" });
		expect(await sendTaskReminders(db, { email: null, link: null }, NOW)).toBe(1);
		const grace = await new NotificationRepository(db).listForUser(GRACE.id, { limit: 20 });
		const byId = (a: unknown, b: unknown) => String(a).localeCompare(String(b));
		expect(
			grace.items
				.filter((item) => item.kind === "task_due")
				.map((item) => item.data?.taskId)
				.toSorted(byId),
		).toEqual([tomorrow.id, late.id].toSorted(byId));
	});

	it("summarizes open tasks by person with overdue counts", async () => {
		await create(ADA, { title: "a", assigneeId: GRACE.id, dueDate: "2026-12-01" });
		await create(ADA, { title: "b", assigneeId: GRACE.id });
		await create(ADA, { title: "c", assigneeId: LIN.id, dueDate: "2026-12-30" });
		await create(ADA, { title: "d" });
		const summary = expectData(await handleTaskSummary(db, { now: NOW }));
		expect(summary.open).toBe(4);
		expect(summary.overdue).toBe(1);
		expect(
			summary.byAssignee.map((row) => [row.person?.id ?? null, row.open, row.overdue]),
		).toEqual([
			[GRACE.id, 2, 1],
			[LIN.id, 1, 0],
			[null, 1, 0],
		]);
	});

	it("keeps a task when its entry is deleted for good, without the link", async () => {
		const { task } = expectData(
			(await create(ADA, { title: "Linked", entry: { collection: "post", id: entryId } })).result,
		);
		await new ContentRepository(db).delete("post", entryId);
		expectData(await handleContentPermanentDelete(db, "post", entryId));
		const row = await db
			.selectFrom("_emdash_tasks")
			.select(["collection", "entry_id"])
			.where("id", "=", task.id)
			.executeTakeFirstOrThrow();
		expect(row).toEqual({ collection: null, entry_id: null });
	});

	it("lists my tasks, unread mentions and drafts in For me", async () => {
		await create(ADA, { title: "For Lin", assigneeId: LIN.id, dueDate: "2026-12-01" });
		await create(ADA, { title: "For Grace", assigneeId: GRACE.id });
		await new NotificationRepository(db).create([
			{ userId: LIN.id, kind: "mention", actorId: ADA.id, subject: "Spring offers" },
			{ userId: LIN.id, kind: "reply", actorId: ADA.id, subject: "Spring offers" },
			{ userId: GRACE.id, kind: "mention", actorId: ADA.id, subject: "Spring offers" },
		]);
		await new ContentRepository(db).create({
			type: "page",
			data: { title: "About" },
			authorId: LIN.id,
		});

		const inbox = expectData(await handleForMe(db, LIN, { limit: 20, now: NOW }));
		expect(inbox.tasks.items.map((task) => [task.title, task.overdue])).toEqual([
			["For Lin", true],
		]);
		expect(inbox.tasks).toMatchObject({ total: 1, overdue: 1 });
		expect(inbox.mentions.items.map((item) => [item.kind, item.actor?.id])).toEqual([
			["mention", ADA.id],
		]);
		expect(inbox.drafts.items.map((draft) => draft.title).toSorted()).toEqual([
			"About",
			"Spring offers",
		]);
		expect(inbox.drafts.total).toBe(2);
		expect(inbox.reviews).toBeNull();
	});
});
