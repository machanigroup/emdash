import { describe, expect, it } from "vitest";

import { pluginManifestSchema, portableTextBlocksSchema } from "../src/index.js";

const vehicleSpec = {
	type: "tresa.vehicle_spec",
	label: "Vehicle spec",
	icon: "car",
	category: "Tresa",
	description: "Engine, range and price for one model",
	fields: [
		{ type: "text_input", action_id: "model", label: "Model" },
		{ type: "number_input", action_id: "range_km", label: "Range (km)", min: 0 },
		{
			type: "select",
			action_id: "fuel",
			label: "Fuel",
			options: [
				{ label: "Electric", value: "ev" },
				{ label: "Petrol", value: "petrol" },
			],
		},
		{ type: "media_picker", action_id: "photo", label: "Photo" },
		{
			type: "repeater",
			action_id: "specs",
			label: "Specs",
			fields: [
				{ type: "text_input", action_id: "name", label: "Name" },
				{ type: "text_input", action_id: "value", label: "Value" },
			],
		},
	],
};

function manifest(portableTextBlocks: unknown) {
	return {
		id: "tresa-blocks",
		version: "1.0.0",
		capabilities: [],
		allowedHosts: [],
		storage: {},
		hooks: [],
		routes: [],
		admin: { company: "tresa", portableTextBlocks },
	};
}

describe("portableTextBlocksSchema", () => {
	it("accepts namespaced blocks with Block Kit fields", () => {
		expect(portableTextBlocksSchema.safeParse([vehicleSpec]).success).toBe(true);
	});

	it.each(["vehicle_spec", "Tresa.vehicle_spec", "tresa.", ".vehicle_spec", "tresa.vehicle.spec"])(
		"rejects the type %s",
		(type) => {
			expect(portableTextBlocksSchema.safeParse([{ ...vehicleSpec, type }]).success).toBe(false);
		},
	);

	it("rejects anything that isn't a declared property, such as code", () => {
		for (const extra of [
			{ component: "./VehicleSpec.tsx" },
			{ render: "return '<div></div>'" },
			{ entry: "@tresa/blocks/admin" },
		]) {
			expect(portableTextBlocksSchema.safeParse([{ ...vehicleSpec, ...extra }]).success).toBe(
				false,
			);
		}
	});

	it("rejects fields that aren't Block Kit form fields", () => {
		for (const field of [
			{ type: "button", action_id: "go", label: "Go" },
			{ type: "secret_input", action_id: "key", label: "Key" },
			{ type: "custom_widget", action_id: "x", label: "X" },
			{ type: "text_input", action_id: "x", label: "X", onChange: "alert(1)" },
			{
				type: "select",
				action_id: "x",
				label: "X",
				options: [{ label: "A", value: "a" }],
				optionsRoute: "options",
			},
		]) {
			expect(
				portableTextBlocksSchema.safeParse([{ ...vehicleSpec, fields: [field] }]).success,
			).toBe(false);
		}
	});

	it("rejects duplicate block types and duplicate field ids", () => {
		expect(portableTextBlocksSchema.safeParse([vehicleSpec, vehicleSpec]).success).toBe(false);
		expect(
			portableTextBlocksSchema.safeParse([
				{
					...vehicleSpec,
					fields: [
						{ type: "text_input", action_id: "model", label: "Model" },
						{ type: "toggle", action_id: "model", label: "Model" },
					],
				},
			]).success,
		).toBe(false);
	});
});

describe("pluginManifestSchema admin.portableTextBlocks", () => {
	it("keeps valid declarations", () => {
		const result = pluginManifestSchema.safeParse(manifest([vehicleSpec]));
		expect(result.success).toBe(true);
		if (!result.success) return;
		expect(result.data.admin.portableTextBlocks).toEqual([vehicleSpec]);
	});

	it("requires the plugin to declare its company", () => {
		const { company: _, ...admin } = manifest([vehicleSpec]).admin;
		const result = pluginManifestSchema.safeParse({ ...manifest([vehicleSpec]), admin });
		expect(result.success).toBe(false);
	});

	it("rejects a block whose prefix isn't the plugin's company", () => {
		const result = pluginManifestSchema.safeParse(
			manifest([{ ...vehicleSpec, type: "azara.room_rates" }]),
		);
		expect(result.success).toBe(false);
		if (result.success) return;
		expect(result.error.issues[0]?.message).toContain('"tresa."');
	});

	it("rejects a malformed company", () => {
		const base = manifest([vehicleSpec]);
		expect(
			pluginManifestSchema.safeParse({ ...base, admin: { ...base.admin, company: "Tresa Motors" } })
				.success,
		).toBe(false);
	});

	it("rejects a manifest with an invalid declaration", () => {
		expect(
			pluginManifestSchema.safeParse(manifest([{ ...vehicleSpec, type: "vehicle_spec" }])).success,
		).toBe(false);
	});
});
