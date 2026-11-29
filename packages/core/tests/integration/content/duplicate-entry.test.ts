import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { setI18nConfig } from "../../../src/i18n/config.js";
import { definePlugin } from "../../../src/plugins/define-plugin.js";
import type { ContentHookEvent } from "../../../src/plugins/types.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import { createTestRuntime } from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const deferred: Array<() => void | Promise<void>> = [];

vi.mock("../../../src/after.js", () => ({
	after: (fn: () => void | Promise<void>) => {
		deferred.push(fn);
	},
}));

async function flushDeferred(): Promise<void> {
	for (const task of deferred.splice(0)) await task();
}

describeEachDialect("duplicating an entry", (dialect) => {
	let ctx: DialectTestContext;
	let runtime: EmDashRuntime;
	let saved: ContentHookEvent[];

	beforeEach(async () => {
		setI18nConfig({ defaultLocale: "en", locales: ["en", "fr"] });
		ctx = await setupForDialect(dialect);
		const registry = new SchemaRegistry(ctx.db);
		await registry.createCollection({
			slug: "posts",
			label: "Posts",
			supports: ["drafts", "revisions"],
		});
		await registry.createField("posts", { slug: "title", label: "Title", type: "string" });
		await registry.createField("posts", { slug: "details", label: "Details", type: "json" });
		await registry.createCollection({ slug: "products", label: "Products" });
		await registry.createField("products", { slug: "label", label: "Label", type: "string" });
		await registry.updateCollection("products", { titleField: "label" });
		saved = [];
		runtime = createTestRuntime(ctx.db, {
			plugins: [
				definePlugin({
					id: "duplicate-probe",
					version: "1.0.0",
					capabilities: ["content:read"],
					hooks: {
						"content:afterSave": {
							handler: async (event) => {
								saved.push(event);
							},
						},
					},
				}),
			],
		});
	});

	afterEach(async () => {
		deferred.splice(0);
		setI18nConfig(null);
		await teardownForDialect(ctx);
	});

	async function create(
		data: Record<string, unknown>,
		options: { slug?: string; locale?: string; translationOf?: string; collection?: string } = {},
	) {
		const result = await runtime.handleContentCreate(options.collection ?? "posts", {
			data,
			slug: options.slug,
			locale: options.locale ?? "en",
			translationOf: options.translationOf,
			authorId: "original-author",
		});
		if (!result.success) throw new Error(result.error.message);
		return result.data.item;
	}

	async function duplicate(
		id: string,
		options: { allTranslations?: boolean; collection?: string } = {},
	) {
		const result = await runtime.handleContentDuplicate(
			options.collection ?? "posts",
			id,
			"copier",
			{ allTranslations: options.allTranslations, actor: { id: "copier", role: 50 } },
		);
		if (!result.success) throw new Error(result.error.message);
		return result.data;
	}

	it("copies every value into a draft owned by the copier, titled and slugged as a copy", async () => {
		const details = { rows: [{ heading: "One", image: { id: "media-1", alt: "A" } }] };
		const original = await create({ title: "Spring sale", details }, { slug: "offers" });
		await runtime.handleContentPublish("posts", original.id);

		const { item } = await duplicate(original.id);

		expect(item.id).not.toBe(original.id);
		expect(item.data.title).toBe("Spring sale (copy)");
		expect(item.data.details).toEqual(details);
		expect(item.slug).toBe("offers-copy");
		expect(item.status).toBe("draft");
		expect(item.publishedAt).toBeNull();
		expect(item.scheduledAt).toBeNull();
		expect(item.authorId).toBe("copier");
	});

	it("numbers further copies -copy-2, -copy-3", async () => {
		const original = await create({ title: "Spring sale" }, { slug: "offers" });

		const slugs = [];
		for (let i = 0; i < 3; i++) slugs.push((await duplicate(original.id)).item.slug);

		expect(slugs).toEqual(["offers-copy", "offers-copy-2", "offers-copy-3"]);
	});

	it("copies the pending draft the editor shows, not the published values", async () => {
		const original = await create({ title: "Published title" }, { slug: "offers" });
		await runtime.handleContentPublish("posts", original.id);
		const staged = await runtime.handleContentUpdate("posts", original.id, {
			data: { title: "Draft title" },
		});
		expect(staged.success).toBe(true);

		const { item } = await duplicate(original.id);

		expect(item.data.title).toBe("Draft title (copy)");
	});

	it("marks the collection's title field as the copy", async () => {
		const original = await create({ label: "Blue mug" }, { slug: "mug", collection: "products" });

		const { item } = await duplicate(original.id, { collection: "products" });

		expect(item.data.label).toBe("Blue mug (copy)");
		expect(item.slug).toBe("mug-copy");
	});

	it("copies only the requested locale into a new translation group by default", async () => {
		const en = await create({ title: "Hello" }, { slug: "hello" });
		await create({ title: "Bonjour" }, { slug: "bonjour", locale: "fr", translationOf: en.id });

		const result = await duplicate(en.id);

		expect(result.translations).toBeUndefined();
		const repo = new ContentRepository(ctx.db);
		const group = await repo.findTranslations("posts", result.item.translationGroup!);
		expect(group.map((entry) => entry.locale)).toEqual(["en"]);
		expect(result.item.translationGroup).not.toBe(en.translationGroup);
	});

	it("copies all translations into one new translation group when asked", async () => {
		const en = await create({ title: "Hello" }, { slug: "hello" });
		const fr = await create(
			{ title: "Bonjour" },
			{ slug: "bonjour", locale: "fr", translationOf: en.id },
		);

		const result = await duplicate(fr.id, { allTranslations: true });

		const repo = new ContentRepository(ctx.db);
		const group = await repo.findTranslations("posts", result.item.translationGroup!);
		expect(
			group.map((entry) => [entry.locale, entry.slug, entry.data.title, entry.authorId]),
		).toEqual([
			["en", "hello-copy", "Hello (copy)", "copier"],
			["fr", "bonjour-copy", "Bonjour (copy)", "copier"],
		]);
		expect(result.item.locale).toBe("fr");
		expect(result.translations?.map((entry) => entry.locale)).toEqual(["en"]);
		expect(result.item.translationGroup).not.toBe(en.translationGroup);
		const originals = await repo.findTranslations("posts", en.translationGroup!);
		expect(originals).toHaveLength(2);
	});

	it("reports each copy to afterSave hooks as a new entry by the copier", async () => {
		const en = await create({ title: "Hello" }, { slug: "hello" });
		await create({ title: "Bonjour" }, { slug: "bonjour", locale: "fr", translationOf: en.id });
		await flushDeferred();
		saved = [];

		const result = await duplicate(en.id, { allTranslations: true });
		await flushDeferred();

		const copies = [result.item, ...(result.translations ?? [])];
		expect(saved).toHaveLength(copies.length);
		for (const copy of copies) {
			const event = saved.find((candidate) => candidate.content.id === copy.id);
			expect(event).toMatchObject({ isNew: true, actor: { id: "copier" } });
		}
	});
});
