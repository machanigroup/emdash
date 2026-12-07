import { portableTextBlockSchema } from "@emdash-cms/plugin-types";
import type { PortableTextBlockDeclaration } from "@emdash-cms/plugin-types";

import { getRequestContext } from "../request-context.js";
import type { BlockFieldDefinition, BlockType } from "./block-types.js";
import type { RepeaterSubField } from "./types.js";

type BlockKitField = NonNullable<PortableTextBlockDeclaration["fields"]>[number];
type BlockKitRepeaterSubField = Extract<BlockKitField, { type: "repeater" }>["fields"][number];

/** A plugin's Portable Text block declarations, as its manifest carries them. */
export interface PluginBlockDeclarations {
	pluginId: string;
	blocks: readonly unknown[] | undefined;
}

const DEFAULT_SITE = "";
// The site runtime and the API handlers can load separate copies of this module
// (workerd's dev module runner does), so they share the providers through globalThis.
const PROVIDERS_KEY = Symbol.for("emdash:plugin-block-types@providers");
const store = globalThis as Record<symbol, unknown>;
const providers = sharedProviders();

function sharedProviders(): Map<string, () => readonly BlockType[]> {
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- private globalThis symbol slot
	const existing = store[PROVIDERS_KEY] as Map<string, () => readonly BlockType[]> | undefined;
	if (existing) return existing;
	const created = new Map<string, () => readonly BlockType[]>();
	store[PROVIDERS_KEY] = created;
	return created;
}

/**
 * Sets where the block types of a site's enabled plugins come from. The site
 * runtime registers itself; schema code reads the current request's site.
 */
export function registerPluginBlockTypesProvider(
	siteId: string | undefined,
	provider: () => readonly BlockType[],
): void {
	providers.set(siteId ?? DEFAULT_SITE, provider);
}

export function unregisterPluginBlockTypesProvider(siteId: string | undefined): void {
	providers.delete(siteId ?? DEFAULT_SITE);
}

/** The block types the enabled plugins of the current request's site declare. */
export function currentPluginBlockTypes(): readonly BlockType[] {
	const provider = providers.get(getRequestContext()?.siteId ?? DEFAULT_SITE);
	return provider?.() ?? [];
}

/** Plugin block types are namespaced `<company>.<block>`; database block type slugs never contain a dot. */
export function isPluginBlockTypeSlug(slug: string): boolean {
	return slug.includes(".");
}

function optionValues(options: readonly { value: string }[]): string[] {
	return options.map((option) => option.value);
}

function repeaterSubField(field: BlockKitRepeaterSubField): RepeaterSubField {
	switch (field.type) {
		case "text_input":
			return {
				slug: field.action_id,
				label: field.label,
				type: field.multiline ? "text" : "string",
			};
		case "number_input":
			return { slug: field.action_id, label: field.label, type: "number" };
		case "select":
			return {
				slug: field.action_id,
				label: field.label,
				type: "select",
				options: optionValues(field.options),
			};
		case "toggle":
			return { slug: field.action_id, label: field.label, type: "boolean" };
		case "media_picker":
			return { slug: field.action_id, label: field.label, type: "url" };
	}
}

/**
 * Maps a Block Kit form field to a block field that accepts the value the
 * Block Kit form writes, so a block saved in rich text and one saved in a
 * blocks field hold the same JSON.
 */
export function blockKitFieldToBlockField(field: BlockKitField): BlockFieldDefinition {
	const base = { slug: field.action_id, label: field.label };
	switch (field.type) {
		case "text_input":
			return withDefault(
				{ ...base, type: field.multiline ? "text" : "string" },
				field.initial_value,
			);
		case "number_input": {
			const validation: BlockFieldDefinition["validation"] = {};
			if (field.min !== undefined) validation.min = field.min;
			if (field.max !== undefined) validation.max = field.max;
			return withDefault(
				{
					...base,
					type: "number",
					...(Object.keys(validation).length > 0 ? { validation } : {}),
				},
				field.initial_value,
			);
		}
		case "select":
		case "radio":
		case "combobox":
			return withDefault(
				{ ...base, type: "select", validation: { options: optionValues(field.options) } },
				field.initial_value,
			);
		case "checkbox":
			return withDefault(
				{ ...base, type: "multiSelect", validation: { options: optionValues(field.options) } },
				field.initial_value,
			);
		case "toggle":
			return withDefault({ ...base, type: "boolean" }, field.initial_value);
		case "date_input":
			return withDefault({ ...base, type: "string" }, field.initial_value);
		case "media_picker":
			return withDefault({ ...base, type: "url" }, field.initial_value);
		case "repeater": {
			const validation: BlockFieldDefinition["validation"] = {
				subFields: field.fields.map(repeaterSubField),
			};
			if (field.min_items !== undefined) validation.minItems = field.min_items;
			if (field.max_items !== undefined) validation.maxItems = field.max_items;
			return withDefault({ ...base, type: "repeater", validation }, field.initial_value);
		}
	}
}

function withDefault(definition: BlockFieldDefinition, value: unknown): BlockFieldDefinition {
	return value === undefined ? definition : { ...definition, defaultValue: value };
}

function fingerprint(declaration: PortableTextBlockDeclaration): string {
	const text = JSON.stringify(declaration.fields ?? []);
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index++) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return `plugin:v1:fnv1a:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * The block types a site's plugins declare, ready for blocks fields. Only
 * namespaced declarations that pass the bundle schema are used; when two
 * plugins declare the same type, the first one wins.
 */
export function pluginBlockTypes(plugins: readonly PluginBlockDeclarations[]): BlockType[] {
	const types = new Map<string, BlockType>();
	for (const plugin of plugins) {
		for (const raw of plugin.blocks ?? []) {
			const parsed = portableTextBlockSchema.safeParse(raw);
			if (!parsed.success) continue;
			const declaration = parsed.data;
			if (types.has(declaration.type)) continue;
			const id = `plugin:${plugin.pluginId}:${declaration.type}`;
			types.set(declaration.type, {
				id,
				slug: declaration.type,
				label: declaration.label,
				...(declaration.description ? { description: declaration.description } : {}),
				...(declaration.icon ? { icon: declaration.icon } : {}),
				...(declaration.category ? { category: declaration.category } : {}),
				currentVersion: 1,
				source: "plugin",
				pluginId: plugin.pluginId,
				versions: [
					{
						id: `${id}:1`,
						blockTypeId: id,
						version: 1,
						fields: (declaration.fields ?? []).map(blockKitFieldToBlockField),
						fingerprint: fingerprint(declaration),
						active: true,
						createdAt: "",
						updatedAt: "",
					},
				],
				createdAt: "",
				updatedAt: "",
			});
		}
	}
	return [...types.values()];
}
