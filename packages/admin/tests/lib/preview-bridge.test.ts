import { describe, expect, it } from "vitest";

import {
	fieldPathOf,
	matchUrlPattern,
	previewTextValues,
	readPreviewBridgeMessage,
	reorderBlocks,
} from "../../src/lib/preview-bridge";

const ORIGIN = "https://site.example";

describe("readPreviewBridgeMessage", () => {
	const frame = {} as Window;
	const select = {
		source: "emdash-preview",
		type: "select",
		ref: { collection: "pages", id: "p1", field: "title" },
	};

	it("reads a message from the preview frame at its origin", () => {
		expect(
			readPreviewBridgeMessage({ data: select, origin: ORIGIN, source: frame }, frame, ORIGIN),
		).toEqual({
			type: "select",
			ref: { collection: "pages", id: "p1", field: "title" },
		});
	});

	it("ignores other windows, other origins and malformed messages", () => {
		const other = {} as Window;
		expect(
			readPreviewBridgeMessage({ data: select, origin: ORIGIN, source: other }, frame, ORIGIN),
		).toBeNull();
		expect(
			readPreviewBridgeMessage(
				{ data: select, origin: "https://evil.example", source: frame },
				frame,
				ORIGIN,
			),
		).toBeNull();
		for (const data of [
			{ ...select, source: "someone-else" },
			{ source: "emdash-preview", type: "select", ref: { collection: "pages" } },
			{ source: "emdash-preview", type: "navigate", path: "//evil.example/x" },
			{
				source: "emdash-preview",
				type: "reorder",
				collection: "pages",
				id: "p1",
				field: "layout",
				keys: [1],
			},
			"select",
		]) {
			expect(
				readPreviewBridgeMessage({ data, origin: ORIGIN, source: frame }, frame, ORIGIN),
			).toBeNull();
		}
	});
});

describe("reorderBlocks", () => {
	const blocks = [
		{ _type: "hero", _key: "a" },
		{ _type: "text", _key: "b" },
		{ _type: "cta", _key: "c" },
	];

	it("puts the blocks in the new order", () => {
		expect(
			reorderBlocks(blocks, ["c", "a", "b"])?.map((block) => (block as { _key: string })._key),
		).toEqual(["c", "a", "b"]);
	});

	it("refuses an order that doesn't name every block once, or changes nothing", () => {
		expect(reorderBlocks(blocks, ["c", "a"])).toBeNull();
		expect(reorderBlocks(blocks, ["c", "a", "a"])).toBeNull();
		expect(reorderBlocks(blocks, ["c", "a", "x"])).toBeNull();
		expect(reorderBlocks(blocks, ["a", "b", "c"])).toBeNull();
		expect(reorderBlocks("not blocks", [])).toBeNull();
	});
});

describe("previewTextValues", () => {
	it("lists text by field path, inside sections too", () => {
		expect(
			previewTextValues(
				{ title: { kind: "string" }, views: { kind: "number" }, layout: { kind: "blocks" } },
				{
					title: "Launch",
					views: 4,
					layout: [
						{
							_type: "hero",
							_key: "hero",
							heading: "Hello",
							items: [{ title: "One" }, { title: "Two" }],
							body: [{ _type: "block", children: [{ _type: "span", text: "Rich" }] }],
						},
					],
				},
			),
		).toEqual({
			title: "Launch",
			"layout.hero.heading": "Hello",
			"layout.hero.items.0.title": "One",
			"layout.hero.items.1.title": "Two",
		});
	});
});

describe("matchUrlPattern", () => {
	it("finds the slug in a path that matches the pattern", () => {
		expect(matchUrlPattern("/stories/{slug}", "/stories/launch-day?x=1")).toBe("launch-day");
		expect(matchUrlPattern("/{category}/{slug}", "/news/launch")).toBe("launch");
		expect(matchUrlPattern("/stories/{slug}", "/news/launch")).toBeNull();
		expect(matchUrlPattern("/stories/{slug}", "/stories/a/b")).toBeNull();
	});
});

describe("fieldPathOf", () => {
	it("names the control's field, nested or top-level", () => {
		document.body.innerHTML = `
			<div data-editorial-field="layout"><input id="field-layout.hero.heading" /></div>
			<div data-editorial-field="title"><span><input id="plain" /></span></div>`;
		expect(fieldPathOf(document.getElementById("field-layout.hero.heading"))).toBe(
			"layout.hero.heading",
		);
		expect(fieldPathOf(document.getElementById("plain"))).toBe("title");
		expect(fieldPathOf(document.body)).toBeNull();
		document.body.innerHTML = "";
	});
});
