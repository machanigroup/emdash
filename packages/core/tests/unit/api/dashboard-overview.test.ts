import type { Kysely } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import { handleDashboardOverview } from "../../../src/api/handlers/dashboard-overview.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { PluginStorageRepository } from "../../../src/database/repositories/plugin-storage.js";
import type { Database } from "../../../src/database/types.js";
import { createPageFixture, createPostFixture } from "../../utils/fixtures.js";
import { setupTestDatabaseWithCollections, teardownTestDatabase } from "../../utils/test-db.js";

const NOW = new Date("2026-12-04T12:00:00.000Z");
const none = { userId: "me", publishing: false, leads: false, health: false, activity: false };

describe("handleDashboardOverview", () => {
	let db: Kysely<Database>;

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	it("returns only the sections the caller asked for", async () => {
		db = await setupTestDatabaseWithCollections();

		const result = await handleDashboardOverview(db, { ...none, publishing: true }, NOW);

		expect(result.success).toBe(true);
		expect(Object.keys(result.data!)).toEqual(["publishing"]);
	});

	it("lists recently published entries newest first, and drafts with the caller's own first", async () => {
		db = await setupTestDatabaseWithCollections();
		const content = new ContentRepository(db);
		await content.create(
			createPostFixture({
				slug: "older",
				status: "published",
				data: { title: "Older post" },
				publishedAt: "2026-12-01T09:00:00.000Z",
			}),
		);
		await content.create(
			createPageFixture({
				slug: "newer",
				status: "published",
				data: { title: "Newer page" },
				publishedAt: "2026-12-03T09:00:00.000Z",
			}),
		);
		await content.create(
			createPostFixture({ slug: "theirs", authorId: "someone", data: { title: "Their draft" } }),
		);
		await content.create(
			createPageFixture({ slug: "mine", authorId: "me", data: { title: "My draft" } }),
		);

		const result = await handleDashboardOverview(db, { ...none, publishing: true }, NOW);
		const publishing = result.data!.publishing!;

		expect(publishing.recentlyPublished.map((entry) => entry.title)).toEqual([
			"Newer page",
			"Older post",
		]);
		expect(publishing.recentlyPublished[0]).toMatchObject({
			collection: "page",
			collectionLabel: "Pages",
			at: "2026-12-03T09:00:00.000Z",
		});
		expect(publishing.drafts.map((entry) => [entry.title, entry.mine])).toEqual([
			["My draft", true],
			["Their draft", false],
		]);
		expect(publishing.draftCount).toBe(2);
		expect(publishing.myDraftCount).toBe(1);
	});

	it("counts form submissions per form since the given time", async () => {
		db = await setupTestDatabaseWithCollections();
		const forms = new PluginStorageRepository(db, "emdash-forms", "forms", ["status", "createdAt"]);
		const submissions = new PluginStorageRepository(db, "emdash-forms", "submissions", [
			"formId",
			"createdAt",
		]);
		await forms.put("contact", { name: "Contact", createdAt: "2026-11-01T00:00:00.000Z" });
		await forms.put("enquiry", { name: "Enquiry", createdAt: "2026-11-01T00:00:00.000Z" });
		await forms.put("quiet", { name: "Quiet", createdAt: "2026-11-01T00:00:00.000Z" });
		await submissions.put("s1", { formId: "contact", createdAt: "2026-12-04T08:00:00.000Z" });
		await submissions.put("s2", { formId: "enquiry", createdAt: "2026-12-04T09:00:00.000Z" });
		await submissions.put("s3", { formId: "enquiry", createdAt: "2026-12-04T10:00:00.000Z" });
		await submissions.put("old", { formId: "contact", createdAt: "2026-12-01T00:00:00.000Z" });

		const result = await handleDashboardOverview(
			db,
			{ ...none, leads: true, since: "2026-12-03T00:00:00.000Z" },
			NOW,
		);

		expect(result.data!.leads).toEqual({
			since: "2026-12-03T00:00:00.000Z",
			total: 3,
			forms: [
				{ id: "enquiry", name: "Enquiry", count: 2 },
				{ id: "contact", name: "Contact", count: 1 },
			],
			formCount: 3,
		});
	});

	it("counts the last week of submissions when there is no last visit", async () => {
		db = await setupTestDatabaseWithCollections();

		const result = await handleDashboardOverview(db, { ...none, leads: true }, NOW);

		expect(result.data!.leads).toMatchObject({
			since: "2026-11-27T12:00:00.000Z",
			total: 0,
			forms: [],
			formCount: 0,
		});
	});

	it("reports the site's health without storage", async () => {
		db = await setupTestDatabaseWithCollections();
		const content = new ContentRepository(db);
		const post = await content.create(
			createPostFixture({ status: "published", publishedAt: "2026-12-02T00:00:00.000Z" }),
		);

		const result = await handleDashboardOverview(db, { ...none, health: true }, NOW);
		const health = result.data!.health!;

		expect(health.lastPublish).toEqual({
			at: "2026-12-02T00:00:00.000Z",
			collection: "post",
			id: post.id,
		});
		expect(health.lastWebhook).toBeNull();
		expect(health.backup).toEqual({ lastAt: null, scheduled: false, storage: false });
		expect(health.scheduled).toMatchObject({ upcoming: 0, overdue: 0, rejected: 0 });
	});

	it("reads team activity from the audit log with people's names", async () => {
		db = await setupTestDatabaseWithCollections();
		await db
			.insertInto("users")
			.values({
				id: "asha",
				email: "asha@example.com",
				name: "Asha Rao",
				role: 40,
				email_verified: 1,
			})
			.execute();
		const audit = new PluginStorageRepository(db, "audit-log", "entries", ["timestamp"]);
		await audit.put("1", {
			timestamp: "2026-12-04T10:00:00.000Z",
			action: "publish",
			collection: "post",
			resourceId: "p1",
			resourceType: "content",
			userId: "asha",
			metadata: { title: "Launch notes" },
		});
		await audit.put("2", {
			timestamp: "2026-12-04T11:00:00.000Z",
			action: "update",
			collection: "post",
			resourceId: "p2",
			resourceType: "content",
			metadata: { title: "Roadmap" },
		});

		const result = await handleDashboardOverview(db, { ...none, activity: true }, NOW);

		expect(result.data!.activity!.source).toBe("audit");
		expect(
			result.data!.activity!.items.map((item) => [item.title, item.action, item.userName]),
		).toEqual([
			["Roadmap", "update", null],
			["Launch notes", "publish", "Asha Rao"],
		]);
	});

	it("falls back to saved revisions when the audit log has no entries", async () => {
		db = await setupTestDatabaseWithCollections();
		await db
			.insertInto("revisions")
			.values({
				id: "r1",
				collection: "post",
				entry_id: "p1",
				data: JSON.stringify({ title: "From a revision" }),
				author_id: null,
			})
			.execute();

		const result = await handleDashboardOverview(db, { ...none, activity: true }, NOW);

		expect(result.data!.activity).toMatchObject({
			source: "revisions",
			items: [{ title: "From a revision", collection: "post", resourceId: "p1" }],
		});
	});
});
