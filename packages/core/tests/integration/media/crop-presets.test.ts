import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleCropPresetList,
	handleCropPresetReplace,
} from "../../../src/api/handlers/crop-presets.js";
import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describe("crop presets", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	it("starts with landscape, square and portrait shapes", async () => {
		const { items } = ok(await handleCropPresetList(db));
		expect(items).toEqual([
			{ id: "landscape", label: "Landscape", ratioWidth: 16, ratioHeight: 9 },
			{ id: "square", label: "Square", ratioWidth: 1, ratioHeight: 1 },
			{ id: "portrait", label: "Portrait", ratioWidth: 4, ratioHeight: 5 },
		]);
	});

	it("replaces the shapes in order, keeping the ids fields refer to", async () => {
		const { items } = ok(
			await handleCropPresetReplace(db, [
				{ label: "Story", ratioWidth: 9, ratioHeight: 16 },
				{ id: "square", label: "Card", ratioWidth: 1, ratioHeight: 1 },
			]),
		);
		expect(items.map((preset) => preset.label)).toEqual(["Story", "Card"]);
		expect(items[1]).toEqual({ id: "square", label: "Card", ratioWidth: 1, ratioHeight: 1 });
		expect(items[0]!.id).not.toBe("square");
	});

	it("refuses two shapes with the same name", async () => {
		const result = await handleCropPresetReplace(db, [
			{ label: "Hero", ratioWidth: 16, ratioHeight: 9 },
			{ label: "hero", ratioWidth: 2, ratioHeight: 1 },
		]);
		expect(result.success).toBe(false);
		expect(ok(await handleCropPresetList(db)).items).toHaveLength(3);
	});
});
