import { afterEach, beforeEach, expect, it } from "vitest";

import { up as backfillPublishedRevisions } from "../../../src/database/migrations/099_revision_published_at.js";
import { RevisionRepository } from "../../../src/database/repositories/revision.js";
import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { definePlugin } from "../../../src/plugins/define-plugin.js";
import type { ContentRevisionRestoreEvent } from "../../../src/plugins/types.js";
import { createTestRuntime } from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const ANA = { id: "user_ana", role: 40 };

async function flushDeferredHooks(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describeEachDialect("published revisions", (dialect) => {
	let ctx: DialectTestContext;
	let runtime: EmDashRuntime;
	let restores: ContentRevisionRestoreEvent[];

	beforeEach(async () => {
		ctx = await setupForDialectWithCollections(dialect);
		restores = [];
		const plugin = definePlugin({
			id: "revision-restore-recorder",
			version: "1.0.0",
			capabilities: ["content:read"],
			hooks: {
				"content:afterRevisionRestore": async (event) => {
					restores.push(event);
				},
			},
		});
		runtime = createTestRuntime(ctx.db, { plugins: [plugin] });
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function createPost(title: string): Promise<string> {
		const created = await runtime.handleContentCreate("post", {
			data: { title },
			slug: "published-history",
		});
		expect(created.success).toBe(true);
		return created.data!.item.id;
	}

	async function saveAndPublish(id: string, title: string): Promise<string> {
		const saved = await runtime.handleContentUpdate("post", id, { data: { title }, actor: ANA });
		expect(saved.success).toBe(true);
		const published = await runtime.handleContentPublish("post", id, { actor: ANA });
		expect(published.success).toBe(true);
		return published.data!.item.liveRevisionId!;
	}

	it("marks each published revision, and only those", async () => {
		const id = await createPost("First");
		const first = await saveAndPublish(id, "First published");
		const draft = await runtime.handleContentUpdate("post", id, {
			data: { title: "Never published" },
			actor: ANA,
		});
		const second = await saveAndPublish(id, "Second published");

		const list = await runtime.handleRevisionList("post", id);
		expect(list.success).toBe(true);
		const byId = new Map(list.data!.items.map((item) => [item.id, item]));
		expect(byId.get(first)?.publishedAt).toEqual(expect.any(String));
		expect(byId.get(second)?.publishedAt).toEqual(expect.any(String));
		expect(byId.get(draft.data!.item.draftRevisionId!)?.publishedAt).toBeNull();
	});

	it("keeps published revisions when pruning old ones", async () => {
		const id = await createPost("First");
		const oldPublish = await saveAndPublish(id, "Old publish");
		for (let i = 0; i < 4; i++) {
			// oxlint-disable-next-line no-await-in-loop -- each save builds on the last
			await runtime.handleContentUpdate("post", id, { data: { title: `Edit ${i}` }, actor: ANA });
		}
		const latest = await saveAndPublish(id, "Latest publish");

		const repo = new RevisionRepository(ctx.db);
		await repo.pruneOldRevisions("post", id, 1);

		const remaining = (await repo.findByEntry("post", id)).map((revision) => revision.id);
		expect(remaining).toContain(oldPublish);
		expect(remaining).toContain(latest);
		expect(remaining.length).toBeLessThan(7);
	});

	it("backfills the live revision of entries published before the column existed", async () => {
		const id = await createPost("First");
		const live = await saveAndPublish(id, "Published");
		await ctx.db.updateTable("revisions").set({ published_at: null }).execute();

		await backfillPublishedRevisions(ctx.db);
		await backfillPublishedRevisions(ctx.db);

		const rows = await ctx.db
			.selectFrom("revisions")
			.select(["id", "published_at", "created_at"])
			.where("entry_id", "=", id)
			.execute();
		for (const row of rows) {
			expect(row.published_at).toBe(row.id === live ? row.created_at : null);
		}
	});

	it("tells plugins which version was restored, and by whom", async () => {
		const id = await createPost("First");
		const published = await saveAndPublish(id, "Published once");
		await saveAndPublish(id, "Published twice");

		const result = await runtime.handleRevisionRestore(published, ANA.id, ANA.role);
		expect(result.success).toBe(true);
		await flushDeferredHooks();

		expect(restores).toHaveLength(1);
		expect(restores[0]).toMatchObject({
			collection: "post",
			actor: { id: ANA.id },
			content: { id },
			revision: { id: published, publishedAt: expect.any(String) },
		});
	});
});
