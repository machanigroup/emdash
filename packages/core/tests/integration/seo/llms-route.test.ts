import type { APIContext } from "astro";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { portableTextToPlainText } from "../../../src/api/handlers/llms.js";
import { GET as getLlmsFull } from "../../../src/astro/routes/llms-full.txt.js";
import { GET as getLlms } from "../../../src/astro/routes/llms.txt.js";
import { createDatabase } from "../../../src/database/connection.js";
import { runMigrations } from "../../../src/database/migrations/runner.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { SeoRepository } from "../../../src/database/repositories/seo.js";
import type { Database } from "../../../src/database/types.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import { setSiteSettings } from "../../../src/settings/index.js";

function mockContext(db: Kysely<Database>, path: string): APIContext {
	return {
		locals: { emdash: { db, config: undefined } },
		url: new URL(`https://example.com${path}`),
		// eslint-disable-next-line typescript/no-unsafe-type-assertion -- minimal stub for tests
	} as unknown as APIContext;
}

const body = (text: string) => [
	{ _type: "block", style: "h2", children: [{ _type: "span", text: "Background" }] },
	{ _type: "block", style: "normal", children: [{ _type: "span", text }] },
	{ _type: "block", listItem: "bullet", children: [{ _type: "span", text: "A point" }] },
];

describe("llms.txt routes", () => {
	let db: Kysely<Database>;
	let repo: ContentRepository;
	let seoRepo: SeoRepository;

	beforeEach(async () => {
		db = createDatabase({ url: ":memory:" });
		await runMigrations(db);
		repo = new ContentRepository(db);
		seoRepo = new SeoRepository(db);
		const registry = new SchemaRegistry(db);
		await registry.createCollection({ slug: "post", label: "Stories", labelSingular: "Story" });
		await registry.createField("post", { slug: "title", label: "Title", type: "string" });
		await registry.createField("post", { slug: "excerpt", label: "Excerpt", type: "text" });
		await registry.createField("post", { slug: "body", label: "Body", type: "portableText" });
		await db
			.updateTable("_emdash_collections")
			.set({ has_seo: 1, url_pattern: "/stories/{slug}" })
			.where("slug", "=", "post")
			.execute();
		await setSiteSettings({ title: "Example Group", tagline: "A family of companies" }, db);
	});

	afterEach(async () => {
		await db.destroy();
	});

	async function story(slug: string, title: string, publishedAt: string) {
		return repo.create({
			type: "post",
			slug,
			data: { title, excerpt: `About ${title}`, body: body(`The text of ${title}.`) },
			status: "published",
			publishedAt,
		});
	}

	it("lists the sitemap's entries by collection, newest first", async () => {
		await story("first", "First story", "2026-01-01T00:00:00Z");
		await story("second", "Second story", "2026-02-01T00:00:00Z");
		const hidden = await story("hidden", "Hidden story", "2026-03-01T00:00:00Z");
		const unlisted = await story("unlisted", "Unlisted story", "2026-04-01T00:00:00Z");
		await seoRepo.upsert("post", hidden.id, { noIndex: true });
		await seoRepo.upsert("post", unlisted.id, { noSitemap: true });

		const res = await getLlms(mockContext(db, "/llms.txt"));
		expect(res.status).toBe(200);
		expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
		expect(await res.text()).toBe(
			[
				"# Example Group",
				"",
				"> A family of companies",
				"",
				"## Stories",
				"",
				"- [Second story](https://example.com/stories/second): About Second story",
				"- [First story](https://example.com/stories/first): About First story",
				"",
			].join("\n"),
		);
	});

	it("prefers the SEO panel's title and description", async () => {
		const entry = await story("first", "First story", "2026-01-01T00:00:00Z");
		await seoRepo.upsert("post", entry.id, { title: "Panel title", description: "Panel text" });

		const text = await (await getLlms(mockContext(db, "/llms.txt"))).text();
		expect(text).toContain("- [Panel title](https://example.com/stories/first): Panel text");
	});

	it("serves the custom llms.txt from the SEO settings", async () => {
		await story("first", "First story", "2026-01-01T00:00:00Z");
		await setSiteSettings({ seo: { llmsTxt: "# Our site\n\n> Written by hand" } }, db);

		expect(await (await getLlms(mockContext(db, "/llms.txt"))).text()).toBe(
			"# Our site\n\n> Written by hand\n",
		);
	});

	it("adds each entry's text to llms-full.txt after the custom llms.txt", async () => {
		await story("first", "First story", "2026-01-01T00:00:00Z");
		await setSiteSettings({ seo: { llmsTxt: "# Our site" } }, db);

		const text = await (await getLlmsFull(mockContext(db, "/llms-full.txt"))).text();
		expect(text).toBe(
			[
				"# Our site",
				"",
				"## Stories",
				"",
				"### First story",
				"",
				"URL: https://example.com/stories/first",
				"",
				"About First story",
				"",
				"#### Background",
				"",
				"The text of First story.",
				"",
				"- A point",
				"",
			].join("\n"),
		);
	});

	it("skips Portable Text it cannot read", () => {
		expect(portableTextToPlainText("not json")).toBe("");
		expect(portableTextToPlainText([{ _type: "image" }, null, { _type: "block" }])).toBe("");
	});
});
