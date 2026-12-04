import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleReviewApprove,
	handleReviewGet,
	handleReviewQueue,
	handleReviewRequestChanges,
	handleReviewSubmit,
	type ReviewActor,
} from "../../../src/api/handlers/review.js";
import { POST as publishRoute } from "../../../src/astro/routes/api/content/[collection]/[id]/publish.js";
import { POST as scheduleRoute } from "../../../src/astro/routes/api/content/[collection]/[id]/schedule.js";
import { AuditRepository } from "../../../src/database/repositories/audit.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { EditorialThreadRepository } from "../../../src/database/repositories/editorial-threads.js";
import type { Database } from "../../../src/database/types.js";
import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { reviewRecipients } from "../../../src/review/notifications.js";
import { loadReviewSettings, saveReviewSettings } from "../../../src/review/settings.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import {
	connectMcpHarness,
	createTestRuntime,
	extractText,
	handlersFromRuntime,
	isErrorResult,
} from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectName,
	type DialectTestContext,
} from "../../utils/test-db.js";

const WRITER: ReviewActor = { id: "user_writer", role: Role.AUTHOR };
const EDITOR_A: ReviewActor = { id: "user_editor_a", role: Role.EDITOR };
const EDITOR_B: ReviewActor = { id: "user_editor_b", role: Role.EDITOR };
const ADMIN: ReviewActor = { id: "user_admin", role: Role.ADMIN };

async function setupSite(dialect: DialectName): Promise<DialectTestContext> {
	const ctx = await setupForDialect(dialect);
	const { db } = ctx;
	const registry = new SchemaRegistry(db);
	await registry.createCollection({
		slug: "post",
		label: "Posts",
		labelSingular: "Post",
		supports: ["revisions", "drafts", "scheduling"],
	});
	await registry.createField("post", { slug: "title", label: "Title", type: "string" });
	await db
		.insertInto("users")
		.values([
			{
				id: WRITER.id,
				email: "writer@example.com",
				name: "Wren",
				role: WRITER.role,
				email_verified: 1,
			},
			{
				id: EDITOR_A.id,
				email: "a@example.com",
				name: "Asha",
				role: EDITOR_A.role,
				email_verified: 1,
			},
			{
				id: EDITOR_B.id,
				email: "b@example.com",
				name: "Bilal",
				role: EDITOR_B.role,
				email_verified: 1,
			},
			{
				id: ADMIN.id,
				email: "admin@example.com",
				name: "Ada",
				role: ADMIN.role,
				email_verified: 1,
			},
		])
		.execute();
	return ctx;
}

/** Machani Group's rule: two approvals before anything publishes. */
async function requireApprovals(db: Kysely<Database>, requiredApprovals: number) {
	await saveReviewSettings(db, {
		...(await loadReviewSettings(db)),
		requiredApprovals,
	});
}

async function createDraft(db: Kysely<Database>, title = "Quarterly results"): Promise<string> {
	const item = await new ContentRepository(db).create({
		type: "post",
		slug: title.toLowerCase().replaceAll(" ", "-"),
		status: "draft",
		data: { title },
		authorId: WRITER.id,
	});
	return item.id;
}

const ref = (id: string) => ({ collection: "post", id });

describeEachDialect("review approvals", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<Database>;
	let runtime: EmDashRuntime;

	beforeEach(async () => {
		ctx = await setupSite(dialect);
		db = ctx.db;
		runtime = createTestRuntime(db);
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("publishes freely while the site requires no approvals", async () => {
		const id = await createDraft(db);
		const published = await runtime.handleContentPublish("post", id);
		expect(published.success).toBe(true);
	});

	describe("Machani Group at 2 approvals", () => {
		beforeEach(async () => {
			await requireApprovals(db, 2);
		});

		it("refuses to publish an entry nobody submitted", async () => {
			const id = await createDraft(db);
			const result = await runtime.handleContentPublish("post", id, {
				actor: { id: ADMIN.id, role: ADMIN.role },
			});
			expect(result).toMatchObject({
				success: false,
				error: { code: "REVIEW_REQUIRED", details: { required: 2, approvals: 0 } },
			});
			expect((await new ContentRepository(db).findById("post", id))?.status).toBe("draft");
		});

		it("refuses with one approval and publishes with two", async () => {
			const id = await createDraft(db);
			const submitted = await handleReviewSubmit(db, WRITER, ref(id));
			expect(submitted.result).toMatchObject({ success: true, data: { status: "in_review" } });
			expect(submitted.event?.kind).toBe("review_requested");

			const first = await handleReviewApprove(db, EDITOR_A, ref(id), {});
			expect(first.result).toMatchObject({ success: true, data: { status: "in_review" } });
			const once = await runtime.handleContentPublish("post", id);
			expect(once).toMatchObject({
				success: false,
				error: { code: "REVIEW_REQUIRED", details: { required: 2, approvals: 1 } },
			});

			const second = await handleReviewApprove(db, EDITOR_B, ref(id), {});
			expect(second.result).toMatchObject({ success: true, data: { status: "approved" } });
			if (!second.result.success) throw new Error("approve failed");
			expect(second.result.data.approvals.map((a) => a.approver?.name)).toEqual(["Asha", "Bilal"]);

			const published = await runtime.handleContentPublish("post", id, {
				actor: { id: WRITER.id, role: WRITER.role },
			});
			expect(published.success).toBe(true);

			const after = await handleReviewGet(db, WRITER, ref(id));
			expect(after).toMatchObject({ success: true, data: { status: "published", approvals: [] } });
		});

		it("counts the same approver once", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			const again = await handleReviewApprove(db, EDITOR_A, ref(id), {});
			expect(again.event).toBeUndefined();
			expect(again.result).toMatchObject({ success: true, data: { approvals: [{}] } });
			expect((await runtime.handleContentPublish("post", id)).success).toBe(false);
		});

		it("resets the count when the draft is edited after approval", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			await handleReviewApprove(db, EDITOR_B, ref(id), {});

			const edited = await runtime.handleContentUpdate("post", id, {
				data: { title: "Quarterly results (revised)" },
			});
			expect(edited.success).toBe(true);

			const review = await handleReviewGet(db, WRITER, ref(id));
			expect(review).toMatchObject({
				success: true,
				data: { status: "in_review", approvals: [], staleApprovals: 2 },
			});
			const refused = await runtime.handleContentPublish("post", id);
			expect(refused).toMatchObject({ success: false, error: { code: "REVIEW_REQUIRED" } });

			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			await handleReviewApprove(db, EDITOR_B, ref(id), {});
			expect((await runtime.handleContentPublish("post", id)).success).toBe(true);
		});

		it("refuses an approval of a draft the reviewer didn't see", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			const seen = await runtime.handleContentGet("post", id);
			if (!seen.success) throw new Error("read failed");
			await runtime.handleContentUpdate("post", id, { data: { title: "Changed meanwhile" } });

			const result = await handleReviewApprove(db, EDITOR_A, ref(id), { _rev: seen.data._rev });
			expect(result.result).toMatchObject({ success: false, error: { code: "CONFLICT" } });
		});

		it("blocks self-approval by the author and the submitter", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, EDITOR_A, ref(id));

			const byAuthor = await handleReviewApprove(db, { ...WRITER, role: Role.EDITOR }, ref(id), {});
			expect(byAuthor.result).toMatchObject({
				success: false,
				error: { code: "REVIEW_SELF_APPROVAL" },
			});
			const bySubmitter = await handleReviewApprove(db, EDITOR_A, ref(id), {});
			expect(bySubmitter.result).toMatchObject({
				success: false,
				error: { code: "REVIEW_SELF_APPROVAL" },
			});
			const view = await handleReviewGet(db, EDITOR_A, ref(id));
			expect(view).toMatchObject({
				success: true,
				data: { can: { approve: false }, approveBlockedBy: "self_approval" },
			});
		});

		it("allows self-approval when the site turns it on", async () => {
			await saveReviewSettings(db, { ...(await loadReviewSettings(db)), allowSelfApproval: true });
			const id = await createDraft(db);
			await handleReviewSubmit(db, EDITOR_A, ref(id));
			const own = await handleReviewApprove(db, EDITOR_A, ref(id), {});
			expect(own.result.success).toBe(true);
		});

		it("only lets the configured roles or named reviewers approve", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			const author = { id: "user_other_author", role: Role.AUTHOR } as const;
			const denied = await handleReviewApprove(db, author, ref(id), {});
			expect(denied.result).toMatchObject({
				success: false,
				error: { code: "REVIEW_NOT_ALLOWED" },
			});

			await saveReviewSettings(db, {
				...(await loadReviewSettings(db)),
				collectionReviewers: { post: [EDITOR_B.id] },
			});
			const notNamed = await handleReviewApprove(db, EDITOR_A, ref(id), {});
			expect(notNamed.result).toMatchObject({
				success: false,
				error: { code: "REVIEW_NOT_ALLOWED" },
			});
			const named = await handleReviewApprove(db, EDITOR_B, ref(id), {});
			expect(named.result.success).toBe(true);
		});

		it("sends an entry back through an editorial thread and clears its approvals", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});

			const sentBack = await handleReviewRequestChanges(db, EDITOR_B, ref(id), {
				reason: "The revenue table needs a source.",
			});
			expect(sentBack.result).toMatchObject({
				success: true,
				data: { status: "changes_requested", approvals: [] },
			});
			if (!sentBack.result.success) throw new Error("request changes failed");
			const threadId = sentBack.result.data.threadId!;
			const thread = await new EditorialThreadRepository(db).getThread(threadId);
			expect(thread?.comments[0]?.body).toBe("The revenue table needs a source.");
			expect(thread?.anchor).toEqual({ type: "entry" });
			expect(sentBack.event).toMatchObject({ kind: "review_changes_requested", threadId });
			expect((await runtime.handleContentPublish("post", id)).success).toBe(false);

			const resubmitted = await handleReviewSubmit(db, WRITER, ref(id));
			expect(resubmitted.result).toMatchObject({ success: true, data: { status: "in_review" } });
		});

		it("writes an audit log entry for every submit, approve, request and publish", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			await handleReviewRequestChanges(db, EDITOR_B, ref(id), { reason: "Fix the date." });
			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			await handleReviewApprove(db, EDITOR_B, ref(id), {});
			await runtime.handleContentPublish("post", id, { actor: { id: ADMIN.id, role: ADMIN.role } });

			const { items } = await new AuditRepository(db).findMany({ resourceId: `post/${id}` });
			const actions = items.map((entry) => `${entry.action}:${entry.actorId}`).toSorted();
			expect(actions).toEqual(
				[
					`review_submit:${WRITER.id}`,
					`review_approve:${EDITOR_A.id}`,
					`review_request_changes:${EDITOR_B.id}`,
					`review_submit:${WRITER.id}`,
					`review_approve:${EDITOR_A.id}`,
					`review_approve:${EDITOR_B.id}`,
					`publish:${ADMIN.id}`,
				].toSorted(),
			);
			const publish = items.find((entry) => entry.action === "publish");
			expect(publish?.details).toMatchObject({
				requiredApprovals: 2,
				approvedBy: [EDITOR_A.id, EDITOR_B.id],
			});
		});

		it("lists entries waiting for my review", async () => {
			const first = await createDraft(db, "First post");
			const second = await createDraft(db, "Second post");
			await createDraft(db, "Not submitted");
			await handleReviewSubmit(db, WRITER, ref(first));
			await handleReviewSubmit(db, WRITER, ref(second));
			await handleReviewApprove(db, EDITOR_A, ref(first), {});

			const forA = await handleReviewQueue(db, EDITOR_A, { limit: 50 });
			expect(forA).toMatchObject({ success: true, data: { items: [{ title: "Second post" }] } });
			const forB = await handleReviewQueue(db, EDITOR_B, { limit: 50 });
			if (!forB.success) throw new Error("queue failed");
			expect(
				forB.data.items
					.map((item) => [item.title, item.approvals])
					.toSorted(([a], [b]) => String(a).localeCompare(String(b))),
			).toEqual([
				["First post", 1],
				["Second post", 0],
			]);
			const forWriter = await handleReviewQueue(db, WRITER, { limit: 50 });
			expect(forWriter).toMatchObject({ success: true, data: { items: [] } });
		});

		it("notifies reviewers on submit and the author on a decision", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			const reviewers = await reviewRecipients(db, {
				kind: "review_requested",
				collection: "post",
				entryId: id,
				actorId: WRITER.id,
			});
			expect(reviewers.map((user) => user.id).toSorted()).toEqual(
				[EDITOR_A.id, EDITOR_B.id, ADMIN.id].toSorted(),
			);
			const author = await reviewRecipients(db, {
				kind: "review_approved",
				collection: "post",
				entryId: id,
				actorId: EDITOR_A.id,
			});
			expect(author.map((user) => user.id)).toEqual([WRITER.id]);
		});
	});

	describe("scheduling", () => {
		beforeEach(async () => {
			await requireApprovals(db, 2);
		});

		it("only schedules approved content", async () => {
			const id = await createDraft(db);
			const refused = await runtime.handleContentSchedule("post", id, "2099-01-01T00:00:00.000Z");
			expect(refused).toMatchObject({ success: false, error: { code: "REVIEW_REQUIRED" } });
			expect((await new ContentRepository(db).findById("post", id))?.scheduledAt).toBeNull();

			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			await handleReviewApprove(db, EDITOR_B, ref(id), {});
			const scheduled = await runtime.handleContentSchedule("post", id, "2099-01-01T00:00:00.000Z");
			expect(scheduled.success).toBe(true);
		});

		it("unschedules an entry edited after its approvals instead of publishing it", async () => {
			const id = await createDraft(db);
			await handleReviewSubmit(db, WRITER, ref(id));
			await handleReviewApprove(db, EDITOR_A, ref(id), {});
			await handleReviewApprove(db, EDITOR_B, ref(id), {});
			const soon = new Date(Date.now() + 60_000).toISOString();
			expect((await runtime.handleContentSchedule("post", id, soon)).success).toBe(true);
			await runtime.handleContentUpdate("post", id, { data: { title: "Edited late" } });

			const dueRuntime = createTestRuntime(db);
			Reflect.set(dueRuntime, "runtimeDeps", {
				...Reflect.get(dueRuntime, "runtimeDeps"),
				now: () => new Date(Date.now() + 120_000),
			});
			await dueRuntime.publishScheduled();

			const stored = await new ContentRepository(db).findById("post", id);
			expect(stored?.status).toBe("draft");
			expect(stored?.scheduledAt).toBeNull();
		});
	});

	describe("REST API and MCP", () => {
		beforeEach(async () => {
			await requireApprovals(db, 2);
		});

		function call(
			route: typeof publishRoute,
			path: string,
			id: string,
			body: Record<string, unknown>,
		): Promise<Response> {
			const url = `http://localhost/_emdash/api/content/post/${id}${path}`;
			return route({
				params: { collection: "post", id },
				request: new Request(url, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}),
				url: new URL(url),
				locals: { user: ADMIN, emdash: handlersFromRuntime(runtime) },
			} as unknown as Parameters<typeof publishRoute>[0]) as Promise<Response>;
		}

		it("refuses publish and schedule over the REST API", async () => {
			const id = await createDraft(db);
			const publish = await call(publishRoute, "/publish", id, {});
			expect(publish.status).toBe(422);
			expect(await publish.json()).toMatchObject({ error: { code: "REVIEW_REQUIRED" } });

			const schedule = await call(scheduleRoute, "/schedule", id, {
				scheduledAt: "2099-01-01T00:00:00.000Z",
			});
			expect(schedule.status).toBe(422);
			expect(await schedule.json()).toMatchObject({ error: { code: "REVIEW_REQUIRED" } });
		});

		it("refuses publish and schedule over MCP", async () => {
			const id = await createDraft(db);
			const harness = await connectMcpHarness({ db, userId: ADMIN.id, userRole: Role.ADMIN });
			try {
				const read = await harness.runtime.handleContentGet("post", id);
				if (!read.success) throw new Error("read failed");
				const publish = await harness.client.callTool({
					name: "content_publish",
					arguments: { collection: "post", id, _rev: read.data._rev },
				});
				expect(isErrorResult(publish)).toBe(true);
				expect(extractText(publish)).toContain("REVIEW_REQUIRED");

				const schedule = await harness.client.callTool({
					name: "content_schedule",
					arguments: {
						collection: "post",
						id,
						scheduledAt: "2099-01-01T00:00:00.000Z",
						_rev: read.data._rev,
					},
				});
				expect(isErrorResult(schedule)).toBe(true);
				expect(extractText(schedule)).toContain("REVIEW_REQUIRED");
				expect((await new ContentRepository(db).findById("post", id))?.status).toBe("draft");
			} finally {
				await harness.cleanup();
			}
		});
	});
});

describe("review settings under multi-site", () => {
	let machaniSite: DialectTestContext;
	let otherSite: DialectTestContext;
	let machani: Kysely<Database>;
	let other: Kysely<Database>;

	beforeEach(async () => {
		machaniSite = await setupSite("sqlite");
		otherSite = await setupSite("sqlite");
		machani = machaniSite.db;
		other = otherSite.db;
	});

	afterEach(async () => {
		await teardownForDialect(machaniSite);
		await teardownForDialect(otherSite);
	});

	it("keeps each site's settings and approvals in its own database", async () => {
		await requireApprovals(machani, 2);
		expect((await loadReviewSettings(other)).requiredApprovals).toBe(0);

		const onMachani = await createDraft(machani);
		const onOther = await createDraft(other);
		expect(await createTestRuntime(machani).handleContentPublish("post", onMachani)).toMatchObject({
			success: false,
			error: { code: "REVIEW_REQUIRED" },
		});
		expect((await createTestRuntime(other).handleContentPublish("post", onOther)).success).toBe(
			true,
		);

		await requireApprovals(other, 1);
		const second = await createDraft(other, "Other site news");
		await handleReviewSubmit(other, WRITER, ref(second));
		await handleReviewApprove(other, EDITOR_A, ref(second), {});
		expect((await createTestRuntime(other).handleContentPublish("post", second)).success).toBe(
			true,
		);
		const machaniRows = await machani.selectFrom("_emdash_review_approvals").selectAll().execute();
		expect(machaniRows).toEqual([]);
	});
});
