import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { handleCalendarEntries } from "../../../src/api/handlers/calendar.js";
import {
	handleReleaseAddEntry,
	handleReleaseCreate,
	handleReleaseGet,
	handleReleaseSchedule,
	publishDueReleases,
	publishRelease,
	revertRelease,
	type ReleaseActor,
} from "../../../src/api/handlers/releases.js";
import { handleReviewApprove, handleReviewSubmit } from "../../../src/api/handlers/review.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { ReleaseRepository } from "../../../src/database/repositories/releases.js";
import type { Database } from "../../../src/database/types.js";
import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { definePlugin } from "../../../src/plugins/define-plugin.js";
import type { ContentReleaseInfo } from "../../../src/plugins/types.js";
import { loadReleasePreview } from "../../../src/preview/release-preview.js";
import { loadReviewSettings, saveReviewSettings } from "../../../src/review/settings.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import { createTestRuntime } from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectName,
	type DialectTestContext,
} from "../../utils/test-db.js";

const EDITOR: ReleaseActor = { id: "user_editor", role: Role.EDITOR };
const REVIEWER = { id: "user_reviewer", role: Role.EDITOR };

async function setupSite(dialect: DialectName): Promise<DialectTestContext> {
	const ctx = await setupForDialect(dialect);
	const registry = new SchemaRegistry(ctx.db);
	for (const [slug, label] of [
		["page", "Pages"],
		["offer", "Offers"],
	] as const) {
		await registry.createCollection({
			slug,
			label,
			labelSingular: label.slice(0, -1),
			supports: ["revisions", "drafts", "scheduling"],
		});
		await registry.createField(slug, { slug: "title", label: "Title", type: "string" });
	}
	await registry.createField("offer", {
		slug: "price",
		label: "Price",
		type: "string",
		required: true,
	});
	await ctx.db
		.insertInto("users")
		.values([
			{
				id: EDITOR.id,
				email: "editor@example.com",
				name: "Esha",
				role: EDITOR.role,
				email_verified: 1,
			},
			{
				id: REVIEWER.id,
				email: "reviewer@example.com",
				name: "Ravi",
				role: REVIEWER.role,
				email_verified: 1,
			},
		])
		.execute();
	return ctx;
}

describeEachDialect("content releases", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<Database>;
	let runtime: EmDashRuntime;
	let events: Array<{ hook: string; release: ContentReleaseInfo | undefined }>;

	beforeEach(async () => {
		ctx = await setupSite(dialect);
		db = ctx.db;
		events = [];
		const record = (hook: string) => async (event: { content: Record<string, unknown> }) => {
			// eslint-disable-next-line typescript/no-unsafe-type-assertion -- set by the runtime for release changes
			events.push({ hook, release: event.content.release as ContentReleaseInfo | undefined });
		};
		runtime = createTestRuntime(db, {
			plugins: [
				definePlugin({
					id: "release-watcher",
					version: "1.0.0",
					capabilities: ["content:read"],
					hooks: {
						"content:afterPublish": { handler: record("publish") },
						"content:afterUnpublish": { handler: record("unpublish") },
					},
				}),
			],
		});
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	/** A published entry with a pending draft, or a new draft when `live` is null. */
	async function entry(
		collection: "page" | "offer",
		slug: string,
		live: Record<string, unknown> | null,
		draft: Record<string, unknown>,
	): Promise<string> {
		const repo = new ContentRepository(db);
		const created = await repo.create({
			type: collection,
			slug,
			status: "draft",
			data: live ?? draft,
			authorId: EDITOR.id,
		});
		if (!live) return created.id;
		const published = await runtime.handleContentPublish(collection, created.id);
		expect(published.success).toBe(true);
		const updated = await runtime.handleContentUpdate(collection, created.id, {
			data: draft,
			authorId: EDITOR.id,
		});
		expect(updated.success).toBe(true);
		return created.id;
	}

	async function launch(): Promise<{ releaseId: string; ids: Record<string, string> }> {
		const ids = {
			home: await entry("page", "home", { title: "Welcome" }, { title: "Diwali at Svasa Homes" }),
			story: await entry("page", "story", { title: "Our story" }, { title: "Our Diwali story" }),
			menu: await entry("page", "festive-menu", null, { title: "Festive menu" }),
			offerA: await entry("offer", "two-bhk", null, { title: "2 BHK", price: "45 L" }),
			offerB: await entry("offer", "three-bhk", null, { title: "3 BHK", price: "68 L" }),
		};
		const created = await handleReleaseCreate(db, EDITOR, {
			name: "Svasa Homes Diwali offer",
			type: "asap",
		});
		if (!created.success) throw new Error("create failed");
		for (const [collection, id] of [
			["page", ids.home],
			["page", ids.story],
			["page", ids.menu],
			["offer", ids.offerA],
			["offer", ids.offerB],
		] as const) {
			const added = await handleReleaseAddEntry(runtime, EDITOR, created.data.id, {
				collection,
				entryId: id,
			});
			expect(added).toMatchObject({ success: true });
		}
		return { releaseId: created.data.id, ids };
	}

	async function title(collection: string, id: string): Promise<string | undefined> {
		const item = await new ContentRepository(db).findById(collection, id);
		return item?.status === "published" ? String(item.data.title) : undefined;
	}

	it("publishes five entries in two collections together, with one last change", async () => {
		const { releaseId, ids } = await launch();

		const detail = await handleReleaseGet(runtime, releaseId);
		if (!detail.success) throw new Error("get failed");
		expect(detail.data.entries).toHaveLength(5);
		expect(detail.data.entries.find((e) => e.entryId === ids.home)?.change).toEqual({
			kind: "changed",
			fields: ["title"],
		});
		expect(detail.data.entries.find((e) => e.entryId === ids.menu)?.change.kind).toBe("new");

		const result = await publishRelease(runtime, releaseId, { actor: EDITOR, source: "api" });
		expect(result).toMatchObject({ success: true, data: { release: { status: "published" } } });

		expect(await title("page", ids.home)).toBe("Diwali at Svasa Homes");
		expect(await title("page", ids.story)).toBe("Our Diwali story");
		expect(await title("page", ids.menu)).toBe("Festive menu");
		expect(await title("offer", ids.offerA)).toBe("2 BHK");
		expect(await title("offer", ids.offerB)).toBe("3 BHK");

		await vi.waitFor(() =>
			expect(events.filter((event) => event.release?.id === releaseId)).toHaveLength(5),
		);
		const last = events.filter((event) => event.release?.last);
		expect(last).toHaveLength(1);
		expect(last[0]!.release?.entries).toHaveLength(5);
	});

	it("publishes none when one entry fails validation", async () => {
		const { releaseId, ids } = await launch();
		const broken = await entry("offer", "villa", null, { title: "Villa" });
		await handleReleaseAddEntry(runtime, EDITOR, releaseId, {
			collection: "offer",
			entryId: broken,
		});

		const result = await publishRelease(runtime, releaseId, { actor: EDITOR, source: "api" });
		expect(result).toMatchObject({
			success: false,
			error: {
				code: "RELEASE_INVALID",
				details: { problems: [{ collection: "offer", entryId: broken }] },
			},
		});

		expect(await title("page", ids.home)).toBe("Welcome");
		expect(await title("page", ids.menu)).toBeUndefined();
		expect(await title("offer", ids.offerA)).toBeUndefined();
		const release = await new ReleaseRepository(db).findById(releaseId);
		expect(release?.status).toBe("open");
		expect(release?.lastError?.problems).toHaveLength(1);
	});

	it("waits for every entry's approvals when the site requires them", async () => {
		const { releaseId, ids } = await launch();
		await saveReviewSettings(db, { ...(await loadReviewSettings(db)), requiredApprovals: 1 });

		const refused = await publishRelease(runtime, releaseId, { actor: EDITOR, source: "api" });
		expect(refused).toMatchObject({ success: false, error: { code: "RELEASE_INVALID" } });
		if (refused.success) throw new Error("unexpected");
		expect(refused.error.details?.problems).toHaveLength(5);

		for (const [collection, id] of Object.entries(ids).map(
			([key, entryId]) => [key.startsWith("offer") ? "offer" : "page", entryId] as const,
		)) {
			await handleReviewSubmit(db, EDITOR, { collection, id });
			await handleReviewApprove(db, REVIEWER, { collection, id }, {});
		}
		const published = await publishRelease(runtime, releaseId, { actor: EDITOR, source: "api" });
		expect(published.success).toBe(true);
	});

	it("keeps an entry in a release from publishing on its own", async () => {
		const { ids } = await launch();
		const alone = await runtime.handleContentPublish("page", ids.home);
		expect(alone).toMatchObject({ success: false, error: { code: "ENTRY_IN_RELEASE" } });
	});

	it("publishes a scheduled release in the sweep and shows it once in the calendar", async () => {
		const { releaseId, ids } = await launch();
		const at = new Date(Date.now() + 60 * 60 * 1000);
		const scheduled = await handleReleaseSchedule(runtime, EDITOR, releaseId, at.toISOString());
		expect(scheduled).toMatchObject({ success: true, data: { status: "scheduled" } });

		expect(await publishDueReleases(runtime, new Date())).toEqual([]);
		const published = await publishDueReleases(runtime, new Date(at.getTime() + 1000));
		expect(published).toHaveLength(5);
		expect(await title("offer", ids.offerB)).toBe("3 BHK");

		const calendar = await handleCalendarEntries(db, {
			from: new Date(Date.now() - 86_400_000).toISOString(),
			to: new Date(at.getTime() + 86_400_000).toISOString(),
			limit: 100,
		});
		if (!calendar.success) throw new Error("calendar failed");
		expect(calendar.data.releases).toMatchObject([{ id: releaseId, entryCount: 5 }]);
		// First publications by the release are shown inside it, not on their own.
		expect(calendar.data.items.map((item) => item.id)).not.toContain(ids.menu);
	});

	it("reverts to the versions that were live before", async () => {
		const { releaseId, ids } = await launch();
		await publishRelease(runtime, releaseId, { actor: EDITOR, source: "api" });

		const reverted = await revertRelease(runtime, releaseId, EDITOR);
		expect(reverted).toMatchObject({ success: true, data: { release: { status: "reverted" } } });

		expect(await title("page", ids.home)).toBe("Welcome");
		expect(await title("page", ids.story)).toBe("Our story");
		expect(await title("page", ids.menu)).toBeUndefined();
		expect(await title("offer", ids.offerA)).toBeUndefined();
		expect(await title("offer", ids.offerB)).toBeUndefined();
	});

	it("previews the release's entries while it is open, and nothing once published", async () => {
		const { releaseId, ids } = await launch();
		const preview = await loadReleasePreview(db, releaseId);
		const byId = (a: string, b: string) => a.localeCompare(b);
		expect(preview?.entries.page?.toSorted(byId)).toEqual(
			[ids.home, ids.story, ids.menu].toSorted(byId),
		);
		expect(preview?.entries.offer).toHaveLength(2);

		await publishRelease(runtime, releaseId, { actor: EDITOR, source: "api" });
		expect((await loadReleasePreview(db, releaseId))?.entries).toEqual({});
	});
});
