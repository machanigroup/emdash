import { afterEach, beforeEach, expect, it } from "vitest";

import { handleBlockTypeList } from "../../../src/api/handlers/block-types.js";
import { loadContentMediaUsageFields } from "../../../src/media/usage/content-fields.js";
import { BlockTypeRegistry } from "../../../src/schema/block-type-registry.js";
import type { BlockType } from "../../../src/schema/block-types.js";
import {
	expandCollectionBlockFields,
	normalizeBlocksData,
} from "../../../src/schema/block-values.js";
import {
	pluginBlockTypes,
	registerPluginBlockTypesProvider,
	unregisterPluginBlockTypesProvider,
} from "../../../src/schema/plugin-block-types.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const vehicleSpec = {
	type: "tresa.vehicle_spec",
	label: "Vehicle spec",
	fields: [
		{ type: "text_input", action_id: "model", label: "Model" },
		{ type: "number_input", action_id: "seats", label: "Seats", min: 1, max: 9 },
		{
			type: "select",
			action_id: "tone",
			label: "Tone",
			options: [
				{ label: "Plain", value: "plain" },
				{ label: "Accent", value: "accent" },
			],
		},
		{
			type: "repeater",
			action_id: "specs",
			label: "Specs",
			fields: [
				{ type: "text_input", action_id: "spec", label: "Spec" },
				{ type: "text_input", action_id: "value", label: "Value" },
			],
		},
	],
};

describeEachDialect("blocks fields with plugin block types", (dialect) => {
	let ctx: DialectTestContext;
	let schema: SchemaRegistry;
	let installed: BlockType[];

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		installed = pluginBlockTypes([{ pluginId: "tresa-blocks", blocks: [vehicleSpec] }]);
		registerPluginBlockTypesProvider(undefined, () => installed);
		schema = new SchemaRegistry(ctx.db);
		await new BlockTypeRegistry(ctx.db).createBlockType({
			slug: "hero",
			label: "Hero",
			fields: [{ slug: "heading", label: "Heading", type: "string", required: true }],
		});
		await schema.createCollection({ slug: "pages", label: "Pages" });
		await schema.createField("pages", {
			slug: "layout",
			label: "Layout",
			type: "blocks",
			validation: { allowedTypes: ["hero", "tresa.vehicle_spec"] },
		});
	});

	afterEach(async () => {
		unregisterPluginBlockTypesProvider(undefined);
		await teardownForDialect(ctx);
	});

	async function pages() {
		const collection = await schema.getCollectionWithFields("pages");
		if (!collection) throw new Error("pages is missing");
		return collection;
	}

	it("accepts a namespaced type only while a plugin on the site declares it", async () => {
		const field = (await pages()).fields.find((candidate) => candidate.slug === "layout");
		expect(field?.validation?.allowedTypes).toEqual(["hero", "tresa.vehicle_spec"]);
		await expect(
			schema.createField("pages", {
				slug: "other",
				label: "Other",
				type: "blocks",
				validation: { allowedTypes: ["acme.unknown"] },
			}),
		).rejects.toMatchObject({ code: "BLOCK_TYPE_NOT_FOUND" });
	});

	it("validates company blocks against the plugin's declared fields", async () => {
		const collection = await pages();
		const saved = await normalizeBlocksData(ctx.db, collection, {
			layout: [
				{ _type: "hero", heading: "Welcome" },
				{
					_type: "tresa.vehicle_spec",
					model: "T-11",
					seats: 3,
					tone: "accent",
					specs: [{ spec: "Payload", value: "11 T" }],
				},
			],
		});
		expect(saved.layout).toMatchObject([
			{ _type: "hero", _version: 1 },
			{ _type: "tresa.vehicle_spec", _version: 1, model: "T-11", seats: 3, tone: "accent" },
		]);

		for (const bad of [{ model: 11 }, { seats: 12 }, { tone: "loud" }]) {
			await expect(
				normalizeBlocksData(ctx.db, collection, {
					layout: [{ _type: "tresa.vehicle_spec", ...bad }],
				}),
			).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
		}
	});

	it("keeps saved company blocks when their plugin is removed", async () => {
		const collection = await pages();
		const saved = await normalizeBlocksData(ctx.db, collection, {
			layout: [
				{ _type: "hero", heading: "Welcome" },
				{ _type: "tresa.vehicle_spec", model: "T-11" },
			],
		});
		const stored = saved.layout as Array<Record<string, unknown>>;

		installed = [];
		const expanded = await expandCollectionBlockFields(ctx.db, collection);
		const layout = expanded.fields.find((field) => field.slug === "layout");
		expect(layout?.blockTypes?.map((type) => type.slug)).toEqual(["hero"]);

		const resaved = await normalizeBlocksData(
			ctx.db,
			collection,
			{
				layout: [
					{ ...stored[0], heading: "Hello" },
					{ ...stored[1], model: "changed" },
				],
			},
			saved,
		);
		expect(resaved.layout).toEqual([{ ...stored[0], heading: "Hello" }, stored[1]]);

		await expect(
			normalizeBlocksData(ctx.db, collection, {
				layout: [{ _type: "tresa.vehicle_spec", model: "T-12" }],
			}),
		).rejects.toMatchObject({ code: "UNSUPPORTED_FIELD_TYPE" });

		await expect(loadContentMediaUsageFields(ctx.db, "pages")).resolves.toBeDefined();

		const updated = await schema.updateField("pages", "layout", {
			validation: { allowedTypes: ["hero", "tresa.vehicle_spec"] },
		});
		expect(updated.validation?.allowedTypes).toEqual(["hero", "tresa.vehicle_spec"]);
	});

	it("lists plugin types after the database's, marked as from a plugin", async () => {
		const result = await handleBlockTypeList(ctx.db);
		if (!result.success) throw new Error(result.error.message);
		expect(
			result.data.items.map((type) => [type.slug, type.source, type.pluginId ?? null]),
		).toEqual([
			["hero", "user", null],
			["tresa.vehicle_spec", "plugin", "tresa-blocks"],
		]);
	});
});
