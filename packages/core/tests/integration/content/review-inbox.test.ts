import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { POST as approveRoute } from "../../../src/astro/routes/api/content/[collection]/[id]/review/approve.js";
import { POST as requestChangesRoute } from "../../../src/astro/routes/api/content/[collection]/[id]/review/request-changes.js";
import { POST as submitRoute } from "../../../src/astro/routes/api/content/[collection]/[id]/review/submit.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { Database } from "../../../src/database/types.js";
import { waitForDeferredTasks } from "../../../src/deferred-tasks.js";
import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { loadReviewSettings, saveReviewSettings } from "../../../src/review/settings.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import { createTestRuntime, handlersFromRuntime } from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const WRITER = { id: "user_writer", role: Role.AUTHOR, name: "Wren" };
const SUBMITTER = { id: "user_editor_a", role: Role.EDITOR, name: "Asha" };
const REVIEWER = { id: "user_editor_b", role: Role.EDITOR, name: "Bilal" };
const ADMIN = { id: "user_admin", role: Role.ADMIN, name: "Ada" };
const DISABLED = { id: "user_gone", role: Role.EDITOR, name: "Gone" };

type Route = typeof submitRoute;

describeEachDialect("review notifications in the in-app inbox", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<Database>;
	let runtime: EmDashRuntime;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		db = ctx.db;
		const registry = new SchemaRegistry(db);
		await registry.createCollection({
			slug: "post",
			label: "Posts",
			labelSingular: "Post",
			supports: ["revisions", "drafts"],
		});
		await registry.createField("post", { slug: "title", label: "Title", type: "string" });
		await db
			.insertInto("users")
			.values(
				[WRITER, SUBMITTER, REVIEWER, ADMIN, DISABLED].map((user) => ({
					id: user.id,
					email: `${user.id}@example.com`,
					name: user.name,
					role: user.role,
					email_verified: 1,
					disabled: user === DISABLED ? 1 : 0,
				})),
			)
			.execute();
		await saveReviewSettings(db, { ...(await loadReviewSettings(db)), requiredApprovals: 2 });
		runtime = createTestRuntime(db);
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function createDraft(title = "Quarterly results"): Promise<string> {
		const item = await new ContentRepository(db).create({
			type: "post",
			slug: title.toLowerCase().replaceAll(" ", "-"),
			status: "draft",
			data: { title },
			authorId: WRITER.id,
		});
		return item.id;
	}

	async function call(
		route: Route,
		path: string,
		id: string,
		user: { id: string; role: number },
		body?: Record<string, unknown>,
	): Promise<Response> {
		const url = `http://localhost/_emdash/api/content/post/${id}/review/${path}`;
		const response = (await route({
			params: { collection: "post", id },
			request: new Request(url, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body ?? {}),
			}),
			url: new URL(url),
			locals: { user, emdash: handlersFromRuntime(runtime) },
		} as unknown as Parameters<Route>[0])) as Response;
		await waitForDeferredTasks();
		return response;
	}

	async function inbox() {
		const rows = await db
			.selectFrom("_emdash_notifications")
			.selectAll()
			.orderBy("user_id")
			.execute();
		return rows.map((row) => ({
			userId: row.user_id,
			kind: row.kind,
			actorId: row.actor_id,
			collection: row.collection,
			entryId: row.entry_id,
			threadId: row.thread_id,
			subject: row.subject,
			excerpt: row.excerpt,
			data: row.data ? (JSON.parse(row.data) as unknown) : null,
		}));
	}

	it("a submit notifies each eligible reviewer once", async () => {
		const id = await createDraft();
		const response = await call(submitRoute, "submit", id, SUBMITTER);
		expect(response.status).toBe(200);

		const rows = await inbox();
		// Not the submitter (who acted), not the author (no approver role), not a disabled account.
		expect(rows.map((row) => row.userId)).toEqual([REVIEWER.id, ADMIN.id].toSorted());
		for (const row of rows) {
			expect(row).toMatchObject({
				kind: "review_requested",
				actorId: SUBMITTER.id,
				collection: "post",
				entryId: id,
				threadId: null,
				subject: "Quarterly results",
				excerpt: null,
			});
		}
	});

	it("an approval notifies the author and the submitter", async () => {
		const id = await createDraft();
		await call(submitRoute, "submit", id, SUBMITTER);
		await db.deleteFrom("_emdash_notifications").execute();

		const response = await call(approveRoute, "approve", id, REVIEWER);
		expect(response.status).toBe(200);

		const rows = await inbox();
		expect(rows.map((row) => row.userId)).toEqual([SUBMITTER.id, WRITER.id].toSorted());
		for (const row of rows) {
			expect(row).toMatchObject({
				kind: "review_approved",
				actorId: REVIEWER.id,
				entryId: id,
				threadId: null,
				subject: "Quarterly results",
				data: { approvals: 1, required: 2 },
			});
		}
	});

	it("a send-back notifies the author and the submitter, with the reason and its thread", async () => {
		const id = await createDraft();
		await call(submitRoute, "submit", id, SUBMITTER);
		await db.deleteFrom("_emdash_notifications").execute();

		const response = await call(requestChangesRoute, "request-changes", id, ADMIN, {
			reason: "Please check the revenue figures.",
		});
		expect(response.status).toBe(200);

		const rows = await inbox();
		expect(rows.map((row) => row.userId)).toEqual([SUBMITTER.id, WRITER.id].toSorted());
		const threadId = rows[0]?.threadId;
		expect(threadId).toEqual(expect.any(String));
		for (const row of rows) {
			expect(row).toMatchObject({
				kind: "review_changes_requested",
				actorId: ADMIN.id,
				entryId: id,
				threadId,
				excerpt: "Please check the revenue figures.",
			});
		}
	});

	it("notifies only the author when the author submitted it", async () => {
		const id = await createDraft();
		await call(submitRoute, "submit", id, { id: WRITER.id, role: WRITER.role });
		const reviewers = await inbox();
		expect(reviewers.map((row) => row.userId)).toEqual(
			[SUBMITTER.id, REVIEWER.id, ADMIN.id].toSorted(),
		);
		await db.deleteFrom("_emdash_notifications").execute();

		await call(approveRoute, "approve", id, REVIEWER);
		expect((await inbox()).map((row) => row.userId)).toEqual([WRITER.id]);
	});
});
