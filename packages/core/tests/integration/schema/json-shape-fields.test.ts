import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { SchemaError, SchemaRegistry } from "../../../src/schema/registry.js";
import { validateSeed } from "../../../src/seed/validate.js";
import { createTestRuntime } from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const contentShape = {
	type: "object",
	fields: [
		{ key: "headline", type: "text", required: true },
		{ key: "hero", type: "image" },
		{
			key: "faqs",
			type: "list",
			items: {
				type: "object",
				fields: [
					{ key: "question", type: "text", required: true },
					{ key: "answer", type: "richText" },
				],
			},
		},
	],
};

describeEachDialect("structured json fields", (dialect) => {
	let ctx: DialectTestContext;
	let runtime: EmDashRuntime;
	let registry: SchemaRegistry;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		registry = new SchemaRegistry(ctx.db);
		await registry.createCollection({ slug: "pages", label: "Pages" });
		await registry.createField("pages", { slug: "title", label: "Title", type: "string" });
		runtime = createTestRuntime(ctx.db);
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("keeps existing values readable and writable when a shape is added later", async () => {
		await registry.createField("pages", { slug: "content", label: "Content", type: "json" });
		const legacy = { headline: "Old", untouched: { deep: [1, 2] } };
		const created = await runtime.handleContentCreate("pages", {
			slug: "home",
			data: { title: "Home", content: legacy },
		});
		expect(created.success).toBe(true);
		if (!created.success) return;

		await registry.updateField("pages", "content", {
			validation: { shape: contentShape as never },
		});

		const read = await runtime.handleContentGet("pages", created.data.item.id);
		expect(read.success).toBe(true);
		if (!read.success) return;
		expect(read.data.item.data.content).toEqual(legacy);

		const updated = await runtime.handleContentUpdate("pages", created.data.item.id, {
			data: {
				content: { ...legacy, faqs: [{ question: "Pets?", answer: "Yes", extra: true }] },
			},
		});
		expect(updated.success).toBe(true);
		if (!updated.success) return;
		expect(updated.data.item.data.content).toEqual({
			headline: "Old",
			untouched: { deep: [1, 2] },
			faqs: [{ question: "Pets?", answer: "Yes", extra: true }],
		});
	});

	it("rejects a write that breaks the shape, naming the path", async () => {
		await registry.createField("pages", {
			slug: "content",
			label: "Content",
			type: "json",
			validation: { shape: contentShape as never },
		});
		const result = await runtime.handleContentCreate("pages", {
			slug: "bad",
			data: { title: "Bad", content: { headline: 42, faqs: [{ answer: "No question" }] } },
		});
		expect(result.success).toBe(false);
		if (result.success) return;
		expect(result.error.code).toBe("VALIDATION_ERROR");
		const issues = (result.error.details as { issues: { path: string }[] }).issues;
		expect(issues.map((issue) => issue.path)).toEqual(
			expect.arrayContaining(["content.headline", "content.faqs.0.question"]),
		);
	});

	it("refuses to save an invalid shape on create and update", async () => {
		await expect(
			registry.createField("pages", {
				slug: "content",
				label: "Content",
				type: "json",
				validation: { shape: { type: "list" } as never },
			}),
		).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

		await registry.createField("pages", { slug: "content", label: "Content", type: "json" });
		await expect(
			registry.updateField("pages", "content", {
				validation: { shape: { type: "object", fields: [{ key: "a", type: "colour" }] } as never },
			}),
		).rejects.toBeInstanceOf(SchemaError);

		await expect(
			registry.createField("pages", {
				slug: "summary",
				label: "Summary",
				type: "text",
				validation: { shape: { type: "text" } as never },
			}),
		).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
	});
});

describe("seed validation of json shapes", () => {
	it("reports an invalid shape with its seed path", () => {
		const result = validateSeed({
			version: "1",
			collections: [
				{
					slug: "pages",
					label: "Pages",
					fields: [
						{
							slug: "content",
							label: "Content",
							type: "json",
							validation: {
								shape: { type: "object", fields: [{ key: "a", type: "text", rows: 3 }] },
							},
						},
					],
				},
			],
		});
		expect(result.valid).toBe(false);
		expect(result.errors.join("\n")).toContain("validation.shape.fields[0].rows");
	});
});
