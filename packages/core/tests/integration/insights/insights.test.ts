import { Role } from "@emdash-cms/auth";
import { sql, type Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handleDashboardInsights, weekStart } from "../../../src/api/handlers/insights.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { Database } from "../../../src/database/types.js";
import {
	describeEachDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const NOW = new Date("2026-12-05T09:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const ahead = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

function expectData<T>(
	result: { success: true; data: T } | { success: false; error: { code: string } },
): T {
	if (!result.success) throw new Error(`Expected success, got ${result.error.code}`);
	return result.data;
}

describe("weekStart", () => {
	it("is the Monday of the UTC week", () => {
		expect(weekStart(new Date("2026-12-05T09:00:00Z"))).toBe("2026-11-30");
		expect(weekStart(new Date("2026-11-30T00:00:00Z"))).toBe("2026-11-30");
		expect(weekStart(new Date("2026-11-29T23:59:59Z"))).toBe("2026-11-23");
	});
});

interface Seed {
	collection: "post" | "page";
	status: "draft" | "published";
	updatedDaysAgo: number;
	publishedDaysAgo?: number;
	scheduledInDays?: number;
	seoDescription?: string | null;
	author?: string;
}

/** Two differently shaped sites, so a number that is right on one by chance is caught on the other. */
const SITES: Record<string, Seed[]> = {
	tresa: [
		{ collection: "post", status: "draft", updatedDaysAgo: 30, author: "user-ada" },
		{ collection: "post", status: "draft", updatedDaysAgo: 15 },
		{ collection: "post", status: "draft", updatedDaysAgo: 2 },
		{ collection: "page", status: "draft", updatedDaysAgo: 100, author: "user-grace" },
		{ collection: "post", status: "published", updatedDaysAgo: 300, publishedDaysAgo: 300 },
		{
			collection: "post",
			status: "published",
			updatedDaysAgo: 3,
			publishedDaysAgo: 3,
			seoDescription: "Fine",
		},
		{
			collection: "post",
			status: "published",
			updatedDaysAgo: 10,
			publishedDaysAgo: 10,
			seoDescription: "  ",
		},
		{ collection: "page", status: "published", updatedDaysAgo: 200, publishedDaysAgo: 200 },
		{ collection: "page", status: "published", updatedDaysAgo: 20, publishedDaysAgo: 20 },
		{
			collection: "post",
			status: "published",
			updatedDaysAgo: 1,
			publishedDaysAgo: 1,
			scheduledInDays: 2,
		},
		{ collection: "page", status: "draft", updatedDaysAgo: 1, scheduledInDays: 9 },
	],
	svasa: [
		{ collection: "page", status: "published", updatedDaysAgo: 400, publishedDaysAgo: 400 },
		{ collection: "page", status: "published", updatedDaysAgo: 5, publishedDaysAgo: 5 },
		{
			collection: "post",
			status: "published",
			updatedDaysAgo: 50,
			publishedDaysAgo: 50,
			seoDescription: "Ok",
		},
		{ collection: "post", status: "published", updatedDaysAgo: 83, publishedDaysAgo: 83 },
		{ collection: "post", status: "published", updatedDaysAgo: 90, publishedDaysAgo: 90 },
		{ collection: "post", status: "draft", updatedDaysAgo: 14.5 },
		{ collection: "page", status: "draft", updatedDaysAgo: 3, scheduledInDays: 6 },
	],
};

async function seed(db: Kysely<Database>, rows: Seed[]) {
	await db
		.updateTable("_emdash_collections")
		.set({ has_seo: 1 })
		.where("slug", "=", "post")
		.execute();
	await db
		.insertInto("users")
		.values(
			["user-ada", "user-grace"].map((id) => ({
				id,
				email: `${id}@example.com`,
				name: id === "user-ada" ? "Ada" : "Grace",
				role: Role.EDITOR,
				email_verified: 1,
			})),
		)
		.execute();
	const repo = new ContentRepository(db);
	for (const [index, row] of rows.entries()) {
		const item = await repo.create({
			type: row.collection,
			data: { title: `Entry ${index}` },
			slug: `entry-${index}`,
			status: row.status,
			authorId: row.author,
		});
		await sql`
			UPDATE ${sql.ref(`ec_${row.collection}`)}
			SET updated_at = ${ago(row.updatedDaysAgo)},
				published_at = ${row.publishedDaysAgo === undefined ? null : ago(row.publishedDaysAgo)},
				scheduled_at = ${row.scheduledInDays === undefined ? null : ahead(row.scheduledInDays)}
			WHERE id = ${item.id}
		`.execute(db);
		if (row.seoDescription !== undefined) {
			await db
				.insertInto("_emdash_seo")
				.values({
					collection: row.collection,
					content_id: item.id,
					seo_title: null,
					seo_description: row.seoDescription,
					seo_image: null,
					seo_canonical: null,
					seo_no_index: 0,
				})
				.execute();
		}
	}
	await db
		.insertInto("media")
		.values([
			{
				id: "m1",
				filename: "a.jpg",
				mime_type: "image/jpeg",
				alt: null,
				decorative: 0,
				storage_key: "a",
				status: "ready",
			},
			{
				id: "m2",
				filename: "b.jpg",
				mime_type: "image/jpeg",
				alt: " ",
				decorative: 0,
				storage_key: "b",
				status: "ready",
			},
			{
				id: "m3",
				filename: "c.jpg",
				mime_type: "image/jpeg",
				alt: "A car",
				decorative: 0,
				storage_key: "c",
				status: "ready",
			},
			{
				id: "m4",
				filename: "d.jpg",
				mime_type: "image/jpeg",
				alt: null,
				decorative: 1,
				storage_key: "d",
				status: "ready",
			},
			{
				id: "m5",
				filename: "e.pdf",
				mime_type: "application/pdf",
				alt: null,
				decorative: 0,
				storage_key: "e",
				status: "ready",
			},
		] as never)
		.execute();
}

/** The same numbers as plain SQL, written independently of the handler. */
async function directCounts(db: Kysely<Database>) {
	const one = async (query: ReturnType<typeof sql<{ n: number | string }>>) =>
		Number((await query.execute(db)).rows[0]?.n ?? 0);
	const both = async (
		where: (table: "ec_post" | "ec_page") => ReturnType<typeof sql<{ n: number | string }>>,
	) => (await one(where("ec_post"))) + (await one(where("ec_page")));
	return {
		staleDrafts: await both(
			(t) =>
				sql`SELECT COUNT(*) AS n FROM ${sql.ref(t)} WHERE status = 'draft' AND deleted_at IS NULL AND updated_at < ${ago(14)}`,
		),
		notUpdated: await both(
			(t) =>
				sql`SELECT COUNT(*) AS n FROM ${sql.ref(t)} WHERE status = 'published' AND deleted_at IS NULL AND updated_at < ${ago(182)}`,
		),
		scheduledThisWeek: await both(
			(t) =>
				sql`SELECT COUNT(*) AS n FROM ${sql.ref(t)} WHERE deleted_at IS NULL AND scheduled_at >= ${NOW.toISOString()} AND scheduled_at < ${ahead(7)}`,
		),
		published12Weeks: await both(
			(t) =>
				sql`SELECT COUNT(*) AS n FROM ${sql.ref(t)} WHERE status = 'published' AND deleted_at IS NULL AND published_at >= ${"2026-09-14T00:00:00.000Z"}`,
		),
		missingSeo: await one(
			sql`SELECT COUNT(*) AS n FROM ec_post e WHERE e.status = 'published' AND e.deleted_at IS NULL
				AND NOT EXISTS (SELECT 1 FROM _emdash_seo s WHERE s.collection = 'post' AND s.content_id = e.id AND TRIM(s.seo_description) <> '')`,
		),
		imagesMissingAlt: await one(
			sql`SELECT COUNT(*) AS n FROM media WHERE mime_type LIKE 'image/%' AND decorative = 0 AND (alt IS NULL OR TRIM(alt) = '')`,
		),
	};
}

describeEachDialect("content insights", (dialect) => {
	const contexts: DialectTestContext[] = [];

	beforeEach(() => {
		contexts.length = 0;
	});
	afterEach(async () => {
		for (const ctx of contexts) await teardownForDialect(ctx);
	});

	for (const [name, rows] of Object.entries(SITES)) {
		it(`matches direct SQL counts on the ${name} site`, async () => {
			const ctx = await setupForDialectWithCollections(dialect);
			contexts.push(ctx);
			await seed(ctx.db, rows);
			const insights = expectData(await handleDashboardInsights(ctx.db, { now: NOW }));
			const direct = await directCounts(ctx.db);

			expect(insights.staleDrafts.total).toBe(direct.staleDrafts);
			expect(insights.notUpdated.total).toBe(direct.notUpdated);
			expect(insights.scheduledThisWeek.total).toBe(direct.scheduledThisWeek);
			expect(insights.publishedPerWeek).toHaveLength(12);
			expect(insights.publishedPerWeek[0]!.weekStart).toBe("2026-09-14");
			expect(insights.publishedPerWeek.at(-1)!.weekStart).toBe("2026-11-30");
			expect(insights.publishedPerWeek.reduce((sum, week) => sum + week.count, 0)).toBe(
				direct.published12Weeks,
			);
			expect(insights.missingSeoDescription.total).toBe(direct.missingSeo);
			expect(insights.imagesMissingAlt).toBe(direct.imagesMissingAlt);
			expect(insights.inReview.total).toBe(0);
		});
	}

	it("lists stale drafts oldest first with their owner, and buckets publishes by week", async () => {
		const ctx = await setupForDialectWithCollections(dialect);
		contexts.push(ctx);
		await seed(ctx.db, SITES.tresa!);
		const insights = expectData(await handleDashboardInsights(ctx.db, { now: NOW }));
		expect(
			insights.staleDrafts.items.map((item) => [
				item.collection,
				item.title,
				item.owner?.name ?? null,
			]),
		).toEqual([
			["page", "Entry 3", "Grace"],
			["post", "Entry 0", "Ada"],
			["post", "Entry 1", null],
		]);
		expect(insights.notUpdated.items.map((item) => item.title)).toEqual(["Entry 4", "Entry 7"]);
		expect(insights.scheduledThisWeek.items.map((item) => item.title)).toEqual(["Entry 9"]);
		// From the week of Nov 9: Entry 8 (Nov 15); none; Entry 6 (Nov 25); Entries 5 and 9 (Dec 2 and 4).
		expect(insights.publishedPerWeek.slice(-4).map((week) => week.count)).toEqual([1, 0, 1, 2]);
		expect(insights.missingSeoDescription.byCollection).toEqual([
			{ collection: "post", label: "Posts", count: 3 },
		]);
	});
});
