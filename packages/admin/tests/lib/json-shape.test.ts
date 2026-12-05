import { describe, expect, it } from "vitest";

import { inferJsonShape, readJsonShape } from "../../src/lib/json-shape";

describe("inferJsonShape", () => {
	it("draws objects with field-name keys as groups, and keys that are data as a map", () => {
		expect(
			inferJsonShape({
				title: "Hello",
				count: 2,
				visible: true,
				price: { "12T": 25, "18T": 32 },
				mileage: { "12T": [6, 4.1, 2.7] },
			}),
		).toEqual({
			type: "object",
			fields: [
				{ key: "title", type: "text", multiline: false },
				{ key: "count", type: "number" },
				{ key: "visible", type: "boolean" },
				{ key: "price", type: "map", values: { type: "number" } },
				{ key: "mileage", type: "map", values: { type: "list", items: { type: "number" } } },
			],
		});
	});

	it("merges the members of a list's objects and spots Portable Text", () => {
		expect(
			inferJsonShape([
				{ href: "/a", label: "A" },
				{ href: "/b", id: "x" },
			]),
		).toEqual({
			type: "list",
			items: {
				type: "object",
				fields: [
					{ key: "href", type: "text", multiline: false },
					{ key: "label", type: "text", multiline: false },
					{ key: "id", type: "text", multiline: false },
				],
			},
		});
		expect(inferJsonShape([{ _type: "block", children: [] }])).toEqual({ type: "richText" });
	});

	it("gives long or multi-line text a multi-line box", () => {
		expect(inferJsonShape("a\nb")).toEqual({ type: "text", multiline: true });
		expect(inferJsonShape("x".repeat(81))).toEqual({ type: "text", multiline: true });
	});
});

describe("readJsonShape", () => {
	it("reads a map shape and refuses one without values", () => {
		expect(readJsonShape({ type: "map", values: { type: "number" } })).not.toBeNull();
		expect(readJsonShape({ type: "map" })).toBeNull();
	});
});
