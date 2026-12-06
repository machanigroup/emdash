import { afterEach, describe, expect, it } from "vitest";

import { runWithContext } from "../../../src/request-context.js";
import {
	blockKitFieldToBlockField,
	currentPluginBlockTypes,
	pluginBlockTypes,
	registerPluginBlockTypesProvider,
	unregisterPluginBlockTypesProvider,
} from "../../../src/schema/plugin-block-types.js";

const vehicleSpec = {
	type: "tresa.vehicle_spec",
	label: "Vehicle spec",
	description: "Figures and a spec table",
	category: "Tresa",
	fields: [
		{ type: "text_input", action_id: "model", label: "Model" },
		{ type: "text_input", action_id: "notes", label: "Notes", multiline: true },
		{ type: "number_input", action_id: "seats", label: "Seats", min: 1, max: 9 },
		{
			type: "select",
			action_id: "tone",
			label: "Tone",
			options: [
				{ label: "Plain", value: "plain" },
				{ label: "Accent", value: "accent" },
			],
			initial_value: "plain",
		},
		{
			type: "checkbox",
			action_id: "markets",
			label: "Markets",
			options: [{ label: "UAE", value: "ae" }],
		},
		{ type: "toggle", action_id: "featured", label: "Featured" },
		{ type: "date_input", action_id: "launch", label: "Launch" },
		{ type: "media_picker", action_id: "photo", label: "Photo" },
		{
			type: "repeater",
			action_id: "specs",
			label: "Specs",
			max_items: 30,
			fields: [
				{ type: "text_input", action_id: "spec", label: "Spec" },
				{ type: "text_input", action_id: "value", label: "Value" },
			],
		},
	],
};

describe("plugin block types", () => {
	afterEach(() => {
		unregisterPluginBlockTypesProvider(undefined);
		unregisterPluginBlockTypesProvider("site-b");
	});

	it("maps Block Kit fields to block fields that accept the same values", () => {
		const [type] = pluginBlockTypes([{ pluginId: "tresa-blocks", blocks: [vehicleSpec] }]);
		expect(type).toMatchObject({
			slug: "tresa.vehicle_spec",
			label: "Vehicle spec",
			description: "Figures and a spec table",
			category: "Tresa",
			source: "plugin",
			pluginId: "tresa-blocks",
			currentVersion: 1,
		});
		expect(type?.versions).toHaveLength(1);
		expect(type?.versions[0]?.fields).toEqual([
			{ slug: "model", label: "Model", type: "string" },
			{ slug: "notes", label: "Notes", type: "text" },
			{ slug: "seats", label: "Seats", type: "number", validation: { min: 1, max: 9 } },
			{
				slug: "tone",
				label: "Tone",
				type: "select",
				validation: { options: ["plain", "accent"] },
				defaultValue: "plain",
			},
			{ slug: "markets", label: "Markets", type: "multiSelect", validation: { options: ["ae"] } },
			{ slug: "featured", label: "Featured", type: "boolean" },
			{ slug: "launch", label: "Launch", type: "string" },
			{ slug: "photo", label: "Photo", type: "url" },
			{
				slug: "specs",
				label: "Specs",
				type: "repeater",
				validation: {
					maxItems: 30,
					subFields: [
						{ slug: "spec", label: "Spec", type: "string" },
						{ slug: "value", label: "Value", type: "string" },
					],
				},
			},
		]);
	});

	it("maps radio and combobox to select", () => {
		const options = [{ label: "One", value: "one" }];
		for (const type of ["radio", "combobox"] as const) {
			expect(
				blockKitFieldToBlockField({ type, action_id: "pick", label: "Pick", options }),
			).toEqual({ slug: "pick", label: "Pick", type: "select", validation: { options: ["one"] } });
		}
	});

	it("skips declarations that aren't namespaced or valid, and keeps the first of a duplicate", () => {
		const types = pluginBlockTypes([
			{
				pluginId: "embeds",
				blocks: [
					{ type: "youtube", label: "YouTube" },
					{ type: "acme.widget", label: "Widget", component: "./Widget.tsx" },
				],
			},
			{ pluginId: "tresa-blocks", blocks: [vehicleSpec] },
			{ pluginId: "tresa-blocks-copy", blocks: [{ ...vehicleSpec, label: "Copy" }] },
			{ pluginId: "none", blocks: undefined },
		]);
		expect(types.map((type) => [type.slug, type.pluginId])).toEqual([
			["tresa.vehicle_spec", "tresa-blocks"],
		]);
	});

	it("fingerprints a type by its fields", () => {
		const [first] = pluginBlockTypes([{ pluginId: "p", blocks: [vehicleSpec] }]);
		const [relabelled] = pluginBlockTypes([
			{ pluginId: "p", blocks: [{ ...vehicleSpec, label: "Renamed" }] },
		]);
		const [changed] = pluginBlockTypes([
			{ pluginId: "p", blocks: [{ ...vehicleSpec, fields: vehicleSpec.fields.slice(1) }] },
		]);
		expect(relabelled?.versions[0]?.fingerprint).toBe(first?.versions[0]?.fingerprint);
		expect(changed?.versions[0]?.fingerprint).not.toBe(first?.versions[0]?.fingerprint);
	});

	it("reads the provider of the request's site", () => {
		const siteA = pluginBlockTypes([{ pluginId: "tresa-blocks", blocks: [vehicleSpec] }]);
		registerPluginBlockTypesProvider(undefined, () => siteA);
		registerPluginBlockTypesProvider("site-b", () => []);

		expect(currentPluginBlockTypes().map((type) => type.slug)).toEqual(["tresa.vehicle_spec"]);
		expect(
			runWithContext({ editMode: false, siteId: "site-b" }, () => currentPluginBlockTypes()),
		).toEqual([]);
		expect(
			runWithContext({ editMode: false, siteId: "site-c" }, () => currentPluginBlockTypes()),
		).toEqual([]);
	});
});
