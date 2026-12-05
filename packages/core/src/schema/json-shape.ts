import { z, type ZodType } from "zod";

import { isSafeUrlFieldValue } from "../utils/url.js";

/**
 * The structure a `json` field declares in `validation.shape`. The admin
 * renders a form from it, and content writes are validated against it. Keys a
 * shape does not declare are kept as they are, and a key it declares may be
 * missing unless it is `required`.
 */
export type JsonShape =
	| JsonObjectShape
	| JsonListShape
	| JsonMapShape
	| JsonTextShape
	| JsonRichTextShape
	| JsonImageShape
	| JsonLinkShape
	| JsonNumberShape
	| JsonBooleanShape;

export type JsonShapeType = JsonShape["type"];

interface JsonShapeBase {
	label?: string;
	description?: string;
	required?: boolean;
}

/** A member of an object shape, stored under `key`. */
export type JsonShapeMember = JsonShape & { key: string };

export interface JsonObjectShape extends JsonShapeBase {
	type: "object";
	fields: JsonShapeMember[];
}

export interface JsonListShape extends JsonShapeBase {
	type: "list";
	items: JsonShape;
	minItems?: number;
	maxItems?: number;
}

/**
 * An object whose keys are data the editor chooses, such as a price per truck
 * class (`{ "12T": 25, "18T": 32 }`), each value matching `values`.
 */
export interface JsonMapShape extends JsonShapeBase {
	type: "map";
	values: JsonShape;
	/** What the keys are, such as "Truck class". */
	keyLabel?: string;
}

export interface JsonTextShape extends JsonShapeBase {
	type: "text";
	multiline?: boolean;
	minLength?: number;
	maxLength?: number;
}

/** Portable Text blocks. A plain string also passes, as data written before the shape did. */
export interface JsonRichTextShape extends JsonShapeBase {
	type: "richText";
}

/**
 * `format: "media"` (the default) stores the object an image field stores, and
 * also accepts a legacy URL string. `format: "url"` stores the URL string only.
 */
export interface JsonImageShape extends JsonShapeBase {
	type: "image";
	format?: "media" | "url";
}

/** `{ href, label? }`, or a bare URL string. */
export interface JsonLinkShape extends JsonShapeBase {
	type: "link";
}

export interface JsonNumberShape extends JsonShapeBase {
	type: "number";
	integer?: boolean;
	min?: number;
	max?: number;
}

export interface JsonBooleanShape extends JsonShapeBase {
	type: "boolean";
}

export const JSON_SHAPE_TYPES: readonly JsonShapeType[] = [
	"object",
	"list",
	"map",
	"text",
	"richText",
	"image",
	"link",
	"number",
	"boolean",
];

export const MAX_JSON_SHAPE_DEPTH = 8;
export const MAX_JSON_SHAPE_NODES = 500;
const MAX_LABEL_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 1000;

const JSON_SHAPE_KEY_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$-]{0,63}$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const COMMON_PROPERTIES = ["type", "label", "description", "required"];
const TYPE_PROPERTIES: Record<JsonShapeType, readonly string[]> = {
	object: ["fields"],
	list: ["items", "minItems", "maxItems"],
	map: ["values", "keyLabel"],
	text: ["multiline", "minLength", "maxLength"],
	richText: [],
	image: ["format"],
	link: [],
	number: ["integer", "min", "max"],
	boolean: [],
};

export type JsonShapeParseResult =
	| { success: true; shape: JsonShape }
	| { success: false; errors: { path: string; message: string }[] };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isShapeType(value: unknown): value is JsonShapeType {
	return typeof value === "string" && (JSON_SHAPE_TYPES as readonly string[]).includes(value);
}

/**
 * Check a shape definition and return a normalized copy. Unknown properties
 * are errors, so a misspelled `item` or `multiLine` is reported instead of
 * silently ignored.
 */
export function parseJsonShape(input: unknown): JsonShapeParseResult {
	const errors: { path: string; message: string }[] = [];
	let nodes = 0;

	const fail = (path: string, message: string): undefined => {
		errors.push({ path: path || "(root)", message });
		return undefined;
	};

	const optionalNumber = (
		node: Record<string, unknown>,
		name: string,
		path: string,
		{ integer, minimum }: { integer?: boolean; minimum?: number } = {},
	): number | undefined => {
		const value = node[name];
		if (value === undefined) return undefined;
		if (typeof value !== "number" || !Number.isFinite(value)) {
			return fail(`${path}.${name}`, "must be a number");
		}
		if (integer && !Number.isInteger(value))
			return fail(`${path}.${name}`, "must be a whole number");
		if (minimum !== undefined && value < minimum) {
			return fail(`${path}.${name}`, `must be at least ${minimum}`);
		}
		return value;
	};

	const optionalBoolean = (node: Record<string, unknown>, name: string, path: string) => {
		const value = node[name];
		if (value === undefined) return undefined;
		if (typeof value !== "boolean") return fail(`${path}.${name}`, "must be true or false");
		return value;
	};

	const optionalString = (
		node: Record<string, unknown>,
		name: string,
		path: string,
		maxLength: number,
	) => {
		const value = node[name];
		if (value === undefined) return undefined;
		if (typeof value !== "string") return fail(`${path}.${name}`, "must be a string");
		if (value.length > maxLength) {
			return fail(`${path}.${name}`, `must be at most ${maxLength} characters`);
		}
		return value;
	};

	const checkRange = (path: string, low?: number, high?: number, names = ["min", "max"]) => {
		if (low !== undefined && high !== undefined && low > high) {
			fail(`${path}.${names[1]}`, `must be greater than or equal to ${names[0]}`);
		}
	};

	const visit = (
		node: unknown,
		path: string,
		depth: number,
		allowed: readonly string[] = [],
	): JsonShape | undefined => {
		nodes++;
		if (nodes > MAX_JSON_SHAPE_NODES) {
			if (nodes === MAX_JSON_SHAPE_NODES + 1) {
				fail("", `a shape can have at most ${MAX_JSON_SHAPE_NODES} entries`);
			}
			return undefined;
		}
		if (!isRecord(node)) return fail(path, "must be an object");
		if (!isShapeType(node.type)) {
			return fail(`${path}.type`, `must be one of ${JSON_SHAPE_TYPES.join(", ")}`);
		}
		const type = node.type;
		const known = new Set([...COMMON_PROPERTIES, ...TYPE_PROPERTIES[type], ...allowed]);
		for (const property of Object.keys(node)) {
			if (!known.has(property)) fail(`${path}.${property}`, `is not a property of a ${type} shape`);
		}

		const common: JsonShapeBase = {};
		const label = optionalString(node, "label", path, MAX_LABEL_LENGTH);
		if (label !== undefined) common.label = label;
		const description = optionalString(node, "description", path, MAX_DESCRIPTION_LENGTH);
		if (description !== undefined) common.description = description;
		const required = optionalBoolean(node, "required", path);
		if (required !== undefined) common.required = required;

		switch (type) {
			case "object": {
				if (depth >= MAX_JSON_SHAPE_DEPTH) {
					return fail(path, `shapes can nest at most ${MAX_JSON_SHAPE_DEPTH} levels`);
				}
				if (!Array.isArray(node.fields)) return fail(`${path}.fields`, "must be an array");
				const fields: JsonShapeMember[] = [];
				const seen = new Set<string>();
				for (const [index, member] of node.fields.entries()) {
					const memberPath = `${path}.fields[${index}]`;
					const key = isRecord(member) ? member.key : undefined;
					if (typeof key !== "string" || !JSON_SHAPE_KEY_PATTERN.test(key)) {
						fail(
							`${memberPath}.key`,
							"must start with a letter, _ or $ and contain only letters, numbers, _, $ and -",
						);
						continue;
					}
					if (FORBIDDEN_KEYS.has(key)) {
						fail(`${memberPath}.key`, `"${key}" is reserved`);
						continue;
					}
					if (seen.has(key)) {
						fail(`${memberPath}.key`, `duplicate key "${key}"`);
						continue;
					}
					seen.add(key);
					const shape = visit(member, memberPath, depth + 1, ["key"]);
					if (shape) fields.push({ key, ...shape });
				}
				return { ...common, type, fields };
			}
			case "list": {
				if (depth >= MAX_JSON_SHAPE_DEPTH) {
					return fail(path, `shapes can nest at most ${MAX_JSON_SHAPE_DEPTH} levels`);
				}
				const items = visit(node.items, `${path}.items`, depth + 1);
				const minItems = optionalNumber(node, "minItems", path, { integer: true, minimum: 0 });
				const maxItems = optionalNumber(node, "maxItems", path, { integer: true, minimum: 1 });
				checkRange(path, minItems, maxItems, ["minItems", "maxItems"]);
				if (!items) return undefined;
				return {
					...common,
					type,
					items,
					...(minItems !== undefined ? { minItems } : {}),
					...(maxItems !== undefined ? { maxItems } : {}),
				};
			}
			case "map": {
				if (depth >= MAX_JSON_SHAPE_DEPTH) {
					return fail(path, `shapes can nest at most ${MAX_JSON_SHAPE_DEPTH} levels`);
				}
				const values = visit(node.values, `${path}.values`, depth + 1);
				const keyLabel = optionalString(node, "keyLabel", path, MAX_LABEL_LENGTH);
				if (!values) return undefined;
				return { ...common, type, values, ...(keyLabel !== undefined ? { keyLabel } : {}) };
			}
			case "text": {
				const multiline = optionalBoolean(node, "multiline", path);
				const minLength = optionalNumber(node, "minLength", path, { integer: true, minimum: 0 });
				const maxLength = optionalNumber(node, "maxLength", path, { integer: true, minimum: 0 });
				checkRange(path, minLength, maxLength, ["minLength", "maxLength"]);
				return {
					...common,
					type,
					...(multiline !== undefined ? { multiline } : {}),
					...(minLength !== undefined ? { minLength } : {}),
					...(maxLength !== undefined ? { maxLength } : {}),
				};
			}
			case "image": {
				const format = node.format;
				if (format !== undefined && format !== "media" && format !== "url") {
					return fail(`${path}.format`, 'must be "media" or "url"');
				}
				return { ...common, type, ...(format !== undefined ? { format } : {}) };
			}
			case "number": {
				const integer = optionalBoolean(node, "integer", path);
				const min = optionalNumber(node, "min", path);
				const max = optionalNumber(node, "max", path);
				checkRange(path, min, max);
				return {
					...common,
					type,
					...(integer !== undefined ? { integer } : {}),
					...(min !== undefined ? { min } : {}),
					...(max !== undefined ? { max } : {}),
				};
			}
			case "richText":
			case "link":
			case "boolean":
				return { ...common, type };
		}
	};

	const shape = visit(input, "shape", 0);
	if (errors.length > 0 || !shape) {
		return { success: false, errors };
	}
	return { success: true, shape };
}

/** `parseJsonShape` errors as one readable line. */
export function formatJsonShapeErrors(
	errors: readonly { path: string; message: string }[],
): string {
	return errors.map((error) => `${error.path}: ${error.message}`).join("; ");
}

const mediaObject = z
	.object({
		id: z.string(),
		src: z.string().optional(),
		alt: z.string().optional(),
	})
	.loose();

const mapKey = z
	.string()
	.min(1, "keys must not be empty")
	.refine((key) => !FORBIDDEN_KEYS.has(key), { message: "this key is reserved" });

const portableTextBlocks = z.array(z.object({ _type: z.string() }).loose());

const urlString = z.string().check((ctx) => {
	if (ctx.value === "" || isSafeUrlFieldValue(ctx.value)) return;
	ctx.issues.push({
		code: "invalid_format",
		format: "url",
		input: ctx.value,
		message: "URL must use http, https, mailto, or tel, or be a site-relative path",
	});
});

/**
 * The Zod schema a value must satisfy to match `shape`. Objects are `loose`,
 * so undeclared keys pass through unchanged.
 */
export function generateJsonShapeSchema(shape: JsonShape): ZodType {
	switch (shape.type) {
		case "object": {
			const members: Record<string, ZodType> = {};
			for (const field of shape.fields) {
				const schema = generateJsonShapeSchema(field);
				members[field.key] = field.required ? schema : schema.nullish();
			}
			return z.object(members).loose();
		}
		case "list": {
			let schema = z.array(
				shape.items.required
					? generateJsonShapeSchema(shape.items)
					: generateJsonShapeSchema(shape.items).nullable(),
			);
			if (shape.minItems !== undefined) schema = schema.min(shape.minItems);
			if (shape.maxItems !== undefined) schema = schema.max(shape.maxItems);
			return schema;
		}
		case "map": {
			const values = shape.values.required
				? generateJsonShapeSchema(shape.values)
				: generateJsonShapeSchema(shape.values).nullable();
			return z.record(mapKey, values);
		}
		case "text": {
			let schema = z.string();
			if (shape.required) schema = schema.min(1, "required (empty value not allowed)");
			if (shape.minLength !== undefined) schema = schema.min(shape.minLength);
			if (shape.maxLength !== undefined) schema = schema.max(shape.maxLength);
			return schema;
		}
		case "richText":
			return z.union([portableTextBlocks, z.string()]);
		case "image":
			return shape.format === "url" ? urlString : z.union([mediaObject, z.string()]);
		case "link":
			return z.union([
				urlString,
				z.object({ href: urlString, label: z.string().optional() }).loose(),
			]);
		case "number": {
			let schema = shape.integer ? z.number().int() : z.number();
			if (shape.min !== undefined) schema = schema.min(shape.min);
			if (shape.max !== undefined) schema = schema.max(shape.max);
			return schema;
		}
		case "boolean":
			return z.boolean();
	}
}

/** The TypeScript type a value matching `shape` has, for generated types. */
export function jsonShapeToTypeScript(shape: JsonShape): string {
	switch (shape.type) {
		case "object": {
			if (shape.fields.length === 0) return "Record<string, unknown>";
			const members = shape.fields.map((field) => {
				const name = JSON.stringify(field.key);
				const type = jsonShapeToTypeScript(field);
				return field.required ? `${name}: ${type}` : `${name}?: ${type} | null`;
			});
			return `{ ${members.join("; ")} }`;
		}
		case "list": {
			const item = jsonShapeToTypeScript(shape.items);
			return shape.items.required ? `Array<${item}>` : `Array<${item} | null>`;
		}
		case "map": {
			const value = jsonShapeToTypeScript(shape.values);
			return shape.values.required ? `Record<string, ${value}>` : `Record<string, ${value} | null>`;
		}
		case "text":
			return "string";
		case "richText":
			return "PortableTextBlock[] | string";
		case "image":
			return shape.format === "url"
				? "string"
				: "{ id: string; src?: string; alt?: string; [key: string]: unknown } | string";
		case "link":
			return "{ href: string; label?: string } | string";
		case "number":
			return "number";
		case "boolean":
			return "boolean";
	}
}
