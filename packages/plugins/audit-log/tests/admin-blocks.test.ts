import { readFileSync } from "node:fs";

import { validateBlockResponse } from "@emdash-cms/blocks/server";
import { parse } from "jsonc-parser";
import { describe, expect, it, vi } from "vitest";

import plugin from "../src/plugin.js";

const manifest = parse(
	readFileSync(new URL("../emdash-plugin.jsonc", import.meta.url), "utf8"),
) as {
	admin: { pages: { path: string }[]; widgets: { id: string }[] };
};
const policy = {
	pluginPagePaths: manifest.admin.pages.map((page) => page.path),
	allowedImageHosts: [],
};

type QueryOptions = { cursor?: string };
type AuditItem = {
	id: string;
	data: {
		timestamp: string;
		action: "create" | "update" | "delete";
		resourceId: string;
		resourceType: "content";
		collection?: string;
	};
};

const firstEntry: AuditItem = {
	id: "entry-1",
	data: {
		timestamp: "2026-01-02T00:00:00.000Z",
		action: "create",
		resourceId: "post-1",
		resourceType: "content",
		collection: "posts",
	},
};
const secondEntry: AuditItem = {
	id: "entry-2",
	data: {
		timestamp: "2026-01-01T00:00:00.000Z",
		action: "update",
		resourceId: "post-2",
		resourceType: "content",
		collection: "posts",
	},
};

function createCtx(
	query: (options: QueryOptions) => Promise<{
		items: AuditItem[];
		cursor?: string;
		hasMore?: boolean;
	}> = async () => ({ items: [] }),
) {
	return {
		storage: { entries: { query: vi.fn(query) } },
		log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
	};
}

async function admin(input: unknown, ctx = createCtx()) {
	// eslint-disable-next-line typescript/no-explicit-any -- exercising the route handler directly
	return (plugin.routes.admin.handler as any)({ input }, ctx);
}

function expectValid(response: { blocks: unknown[] }) {
	expect(validateBlockResponse(response, policy)).toEqual({ valid: true, errors: [] });
}

describe("audit-log admin responses", () => {
	it("returns a valid empty history table with its empty state", async () => {
		const response = await admin({ type: "page_load", page: "/history" });
		expectValid(response);

		const table = response.blocks[2] as Record<string, unknown>;
		expect(table).toMatchObject({
			type: "table",
			page_action_id: "load-page",
			row_action_id: "open-entry",
			pagination: { page_size: 50 },
		});
		expect(table.rows).toEqual([]);
	});

	it("isolates a title from the sentence around it, so an Arabic title keeps its order", async () => {
		const arabic = {
			id: "entry-ar",
			data: { ...firstEntry.data, metadata: { title: "الروابط والتعليقات 35" } },
		} as unknown as AuditItem;
		const response = await admin(
			{ type: "page_load", page: "/history" },
			createCtx(async () => ({ items: [arabic] })),
		);
		expectValid(response);
		const table = response.blocks[2] as { rows: Array<{ change: string }> };
		const fsi = String.fromCodePoint(0x2068);
		const pdi = String.fromCodePoint(0x2069);
		expect(table.rows[0]!.change).toBe(`EmDash created “${fsi}الروابط والتعليقات 35${pdi}”`);
	});

	it("says each change in words and pages forward and back", async () => {
		const query = vi.fn(async ({ cursor }: QueryOptions) =>
			cursor === "cursor-2"
				? { items: [secondEntry], cursor: undefined, hasMore: false }
				: { items: [firstEntry], cursor: "cursor-2", hasMore: true },
		);
		const ctx = createCtx(query);
		const firstPage = await admin({ type: "page_load", page: "/history" }, ctx);
		expectValid(firstPage);
		const table = firstPage.blocks[2] as {
			rows: unknown[];
			pagination: { next?: string; previous?: string; first?: string };
			page_action_id: string;
			block_id: string;
		};
		expect(table.rows).toEqual([
			{
				id: "entry-1",
				change: "EmDash created an entry",
				collection: "posts",
				time: firstEntry.data.timestamp,
			},
		]);
		expect(table.pagination.previous).toBeUndefined();
		expect(table.pagination.next).toBeDefined();

		const second = await admin(
			{
				type: "block_action",
				action_id: table.page_action_id,
				block_id: table.block_id,
				value: { cursor: table.pagination.next, page_size: 50 },
			},
			ctx,
		);
		expectValid(second);
		expect(query).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "cursor-2" }));
		const secondTable = second.blocks[2] as typeof table;
		expect(secondTable.rows).toEqual([
			{
				id: "entry-2",
				change: "EmDash edited an entry",
				collection: "posts",
				time: secondEntry.data.timestamp,
			},
		]);
		expect(secondTable.pagination.next).toBeUndefined();
		expect(secondTable.pagination.previous).toBe("[]");
		expect(second.query).toEqual({ pages: JSON.stringify(["cursor-2"]) });
	});

	it("opens a change's details in a panel and keeps the page in the query", async () => {
		const ctx = createCtx(async () => ({ items: [firstEntry], hasMore: false }));
		const response = await admin(
			{
				type: "block_action",
				action_id: "open-entry",
				value: { id: "entry-1" },
				query: { size: "25" },
			},
			ctx,
		);
		expectValid(response);
		expect(response.query).toEqual({ size: "25", entry: "entry-1" });
		expect(response.panel).toMatchObject({ title: "Change", close_action_id: "close-entry" });
		expect(response.panel.blocks[0]).toEqual({ type: "section", text: "EmDash created an entry" });
		expect((response.blocks[2] as Record<string, unknown>).selected_row).toBe("entry-1");

		const closed = await admin(
			{ type: "block_action", action_id: "close-entry", query: response.query },
			ctx,
		);
		expectValid(closed);
		expect(closed.panel).toBeUndefined();
		expect(closed.query).toEqual({ size: "25" });
	});

	it.each([
		["populated", [firstEntry], { type: "timeline" }],
		["empty", [], { type: "context", text: "No recent activity" }],
	])("returns a valid %s recent-activity widget", async (_name, items, expected) => {
		const response = await admin(
			{ type: "page_load", page: "widget:recent-activity" },
			createCtx(async () => ({ items })),
		);
		expectValid(response);
		expect(response.blocks[0]).toMatchObject(expected);
	});

	it("returns valid empty blocks for unknown interactions", async () => {
		const response = await admin({ type: "unknown" });
		expect(response).toEqual({ blocks: [] });
		expectValid(response);
	});

	it.each([
		["history", { type: "page_load", page: "/history" }],
		["widget", { type: "page_load", page: "widget:recent-activity" }],
	])("returns a valid error response when %s storage fails", async (_name, input) => {
		const ctx = createCtx(async () => {
			throw new Error("storage unavailable");
		});
		const response = await admin(input, ctx);
		expectValid(response);
		expect(response.blocks[0]).toMatchObject({ type: "context" });
	});
});
