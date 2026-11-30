/**
 * The structure a `json` field declares in `validation.shape`. The server
 * checks a shape when the field is saved; `readJsonShape` only guards the
 * editor against a manifest it cannot draw.
 */
export type JsonShape =
	| (JsonShapeBase & { type: "object"; fields: JsonShapeMember[] })
	| (JsonShapeBase & { type: "list"; items: JsonShape; minItems?: number; maxItems?: number })
	| (JsonShapeBase & { type: "text"; multiline?: boolean; minLength?: number; maxLength?: number })
	| (JsonShapeBase & { type: "richText" })
	| (JsonShapeBase & { type: "image"; format?: "media" | "url" })
	| (JsonShapeBase & { type: "link" })
	| (JsonShapeBase & { type: "number"; integer?: boolean; min?: number; max?: number })
	| (JsonShapeBase & { type: "boolean" });

interface JsonShapeBase {
	label?: string;
	description?: string;
	required?: boolean;
}

export type JsonShapeMember = JsonShape & { key: string };

export function isJsonRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const LEAF_TYPES = new Set(["text", "richText", "image", "link", "number", "boolean"]);

function isJsonShape(value: unknown): value is JsonShape {
	if (!isJsonRecord(value) || typeof value.type !== "string") return false;
	if (value.type === "object") {
		return (
			Array.isArray(value.fields) &&
			value.fields.every(
				(member: unknown) =>
					isJsonRecord(member) && typeof member.key === "string" && isJsonShape(member),
			)
		);
	}
	if (value.type === "list") return isJsonShape(value.items);
	return LEAF_TYPES.has(value.type);
}

export function readJsonShape(value: unknown): JsonShape | null {
	return isJsonShape(value) ? value : null;
}

/** The value a new list item or a fresh form starts with. */
export function emptyJsonShapeValue(shape: JsonShape): unknown {
	switch (shape.type) {
		case "object":
			return {};
		case "list":
			return [];
		case "text":
			return "";
		case "boolean":
			return false;
		default:
			return null;
	}
}

/** A readable name for a key with no label: `hero_title` and `heroTitle` become "Hero title". */
export function humanizeJsonKey(key: string): string {
	const words = key
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/[_\-$]+/g, " ")
		.trim()
		.toLowerCase();
	return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** Text that names a list item: the first non-empty text member of an object item. */
export function jsonItemSummary(shape: JsonShape, value: unknown): string {
	if (typeof value === "string" && shape.type === "text") return value;
	if (shape.type !== "object" || !isJsonRecord(value)) return "";
	for (const member of shape.fields) {
		const memberValue = value[member.key];
		if (member.type === "text" && typeof memberValue === "string" && memberValue.trim()) {
			return memberValue.trim();
		}
	}
	return "";
}

/** Whether an entry has anything in `value`: empty strings, lists and objects count as nothing. */
export function hasJsonValue(value: unknown): boolean {
	if (value == null) return false;
	if (typeof value === "string") return value.trim() !== "";
	if (Array.isArray(value)) return value.length > 0;
	if (isJsonRecord(value)) return Object.values(value).some(hasJsonValue);
	return true;
}

export function jsonMemberLabel(member: JsonShapeMember): string {
	return member.label ?? humanizeJsonKey(member.key);
}

/** Whether `label` or a label anywhere inside `shape` contains `query`, which must be lower case. */
export function jsonShapeMatches(shape: JsonShape, label: string, query: string): boolean {
	if (label.toLocaleLowerCase().includes(query)) return true;
	if (shape.type === "object") {
		return shape.fields.some((member) => jsonShapeMatches(member, jsonMemberLabel(member), query));
	}
	if (shape.type === "list") return jsonShapeMatches(shape.items, shape.items.label ?? "", query);
	return false;
}
