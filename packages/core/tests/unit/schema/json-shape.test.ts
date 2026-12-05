import { describe, expect, it } from "vitest";

import { jsonShapeToTypeScript, parseJsonShape } from "../../../src/schema/json-shape.js";
import type { CollectionWithFields, Field } from "../../../src/schema/types.js";
import { generateFieldSchema, generateTypeScript } from "../../../src/schema/zod-generator.js";

const pageShape = {
	type: "object",
	fields: [
		{ key: "title", type: "text", required: true, maxLength: 80 },
		{ key: "body", type: "richText" },
		{ key: "hero", type: "image" },
		{ key: "logoUrl", type: "image", format: "url" },
		{ key: "cta", type: "link" },
		{ key: "visible", type: "boolean" },
		{
			key: "stats",
			type: "list",
			maxItems: 3,
			items: {
				type: "object",
				fields: [
					{ key: "label", type: "text" },
					{ key: "value", type: "number", integer: true, min: 0 },
				],
			},
		},
	],
};

function jsonField(
	shape: unknown,
	required = false,
): Pick<Field, "type" | "validation" | "required"> {
	return { type: "json", required, validation: { shape: shape as never } };
}

describe("parseJsonShape", () => {
	it("accepts every shape type, nested", () => {
		const result = parseJsonShape(pageShape);
		expect(result.success).toBe(true);
	});

	it("reports misspelled properties, bad keys and duplicates by path", () => {
		const result = parseJsonShape({
			type: "object",
			fields: [
				{ key: "title", type: "text", multiLine: true },
				{ key: "title", type: "text" },
				{ key: "__proto__", type: "boolean" },
				{ key: "9lives", type: "boolean" },
				{ key: "items", type: "list", item: { type: "text" } },
				{ key: "count", type: "number", min: 5, max: 1 },
				{ key: "kind", type: "select" },
			],
		});
		expect(result.success).toBe(false);
		if (result.success) return;
		const paths = result.errors.map((error) => error.path);
		expect(paths).toEqual(
			expect.arrayContaining([
				"shape.fields[0].multiLine",
				"shape.fields[1].key",
				"shape.fields[2].key",
				"shape.fields[3].key",
				"shape.fields[4].item",
				"shape.fields[4].items",
				"shape.fields[5].max",
				"shape.fields[6].type",
			]),
		);
	});

	it("limits nesting depth", () => {
		let shape: Record<string, unknown> = { type: "text" };
		for (let i = 0; i < 12; i++) shape = { type: "list", items: shape };
		const result = parseJsonShape(shape);
		expect(result.success).toBe(false);
	});
});

describe("json field with a shape", () => {
	const schema = generateFieldSchema(jsonField(pageShape));

	it("accepts matching values and keeps keys the shape does not declare", () => {
		const value = {
			title: "Welcome",
			body: [{ _type: "block", children: [] }],
			hero: { id: "m1", src: "/a.jpg", alt: "A" },
			logoUrl: "https://example.com/logo.svg",
			cta: { href: "/contact", label: "Contact" },
			visible: true,
			stats: [{ label: "Rooms", value: 12, note: "kept" }],
			legacyKey: { anything: [1, 2, 3] },
		};
		expect(schema.parse(value)).toEqual(value);
	});

	it("accepts the loose forms data written before the shape uses", () => {
		const result = schema.safeParse({
			title: "Hi",
			body: "plain text",
			hero: "https://example.com/a.jpg",
			cta: "https://example.com",
		});
		expect(result.success).toBe(true);
	});

	it("allows declared keys that are absent or null unless required", () => {
		expect(schema.safeParse({ title: "Hi", hero: null }).success).toBe(true);
		expect(schema.safeParse({ hero: null }).success).toBe(false);
		expect(schema.safeParse({ title: "" }).success).toBe(false);
	});

	it("rejects values of the wrong type with paths into the value", () => {
		const result = schema.safeParse({
			title: "x".repeat(81),
			visible: "yes",
			cta: { href: "javascript:alert(1)" },
			stats: [{ value: 1.5 }, { value: -1 }],
		});
		expect(result.success).toBe(false);
		if (result.success) return;
		const paths = result.error.issues.map((issue) => issue.path.join("."));
		expect(paths).toEqual(
			expect.arrayContaining(["title", "visible", "stats.0.value", "stats.1.value"]),
		);
		expect(paths.some((path) => path.startsWith("cta"))).toBe(true);
	});

	it("enforces list bounds", () => {
		const result = schema.safeParse({ title: "Hi", stats: [{}, {}, {}, {}] });
		expect(result.success).toBe(false);
		if (result.success) return;
		expect(result.error.issues[0]).toMatchObject({ code: "too_big", path: ["stats"] });
	});

	it("leaves a json field without a shape unchecked", () => {
		const plain = generateFieldSchema({ type: "json", required: false, validation: undefined });
		expect(plain.safeParse([1, "two", { three: 3 }]).success).toBe(true);
	});

	it("generates a TypeScript type from the shape", () => {
		const collection: CollectionWithFields = {
			id: "c1",
			slug: "pages",
			label: "Pages",
			supports: [],
			hasSeo: false,
			hidden: false,
			commentsEnabled: false,
			commentsModeration: "first_time",
			commentsClosedAfterDays: 0,
			commentsAutoApproveUsers: false,
			editLocking: true,
			createdAt: "",
			updatedAt: "",
			fields: [
				{
					id: "f1",
					collectionId: "c1",
					slug: "content",
					label: "Content",
					type: "json",
					columnType: "JSON",
					required: false,
					unique: false,
					sortOrder: 0,
					searchable: false,
					indexed: false,
					translatable: true,
					createdAt: "",
					validation: { shape: pageShape as never },
				},
			],
		};
		const output = generateTypeScript(collection);
		expect(output).toContain('"title": string');
		expect(output).toContain(
			'"stats"?: Array<{ "label"?: string | null; "value"?: number | null } | null> | null',
		);
	});
});

describe("map shape", () => {
	const tableShape = {
		type: "object",
		fields: [
			{
				key: "price",
				type: "map",
				keyLabel: "Truck class",
				values: { type: "number", min: 0 },
			},
			{
				key: "mileage",
				type: "map",
				values: { type: "list", items: { type: "number", required: true } },
			},
		],
	};
	const schema = generateFieldSchema(jsonField(tableShape));

	it("parses keyLabel and values, and reports a missing values shape", () => {
		const result = parseJsonShape(tableShape);
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.shape.type === "object" && result.shape.fields[0]).toMatchObject({
				type: "map",
				keyLabel: "Truck class",
				values: { type: "number" },
			});
		}
		const missing = parseJsonShape({ type: "map", vaules: { type: "text" } });
		expect(missing.success).toBe(false);
		if (!missing.success) {
			expect(missing.errors.map((error) => error.path)).toEqual(
				expect.arrayContaining(["shape.vaules", "shape.values"]),
			);
		}
	});

	it("accepts keys that are data, not field names, and checks each value", () => {
		const value = {
			price: { "12T": 25, "1.5": 32 },
			mileage: { "12T": [6, 4.1, 2.7] },
		};
		expect(schema.parse(value)).toEqual(value);
		expect(schema.safeParse({ price: { "12T": "25" } }).success).toBe(false);
		expect(schema.safeParse({ price: { "12T": -1 } }).success).toBe(false);
		expect(schema.safeParse({ mileage: { "12T": [6, null] } }).success).toBe(false);
		expect(schema.safeParse({ price: ["25"] }).success).toBe(false);
	});

	it("rejects empty and reserved keys", () => {
		expect(schema.safeParse({ price: { "": 1 } }).success).toBe(false);
		expect(schema.safeParse({ price: { constructor: 1 } }).success).toBe(false);
		const parsed = schema.parse(JSON.parse('{"price":{"__proto__":1,"12T":2}}'));
		expect(Object.keys((parsed as { price: object }).price)).toEqual(["12T"]);
	});

	it("generates a record type", () => {
		const result = parseJsonShape(tableShape);
		if (!result.success) throw new Error("shape should parse");
		expect(jsonShapeToTypeScript(result.shape)).toBe(
			'{ "price"?: Record<string, number | null> | null; "mileage"?: Record<string, Array<number> | null> | null }',
		);
	});
});
