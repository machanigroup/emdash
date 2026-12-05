/**
 * The admin's side of the click-to-edit preview bridge. The site side lives in core
 * (`emdash/preview-bridge`), which the admin can't import, so the message names are repeated here.
 */

const BRIDGE_SOURCE = "emdash-preview";
const PATH_END = /[?#]/;
const PLACEHOLDER = /^\{[a-z_]+\}$/;
const ADMIN_SOURCE = "emdash-admin";

export interface PreviewEntry {
	collection: string;
	id: string;
}

/** What the clicked element shows: an entry, and a field path in the `?field=` link form. */
export interface PreviewRef extends PreviewEntry {
	field?: string;
	locale?: string;
	kind?: "section";
}

export type PreviewBridgeMessage =
	| { type: "ready"; path: string; entries: PreviewEntry[] }
	| { type: "select"; ref: PreviewRef }
	| { type: "navigate"; path: string }
	| { type: "reorder"; collection: string; id: string; field: string; keys: string[] };

export type PreviewAdminMessage =
	| { type: "init"; labels: { reorder: string } }
	| { type: "highlight"; entry: PreviewEntry; field: string | null }
	| {
			type: "draft";
			entry: PreviewEntry;
			previous: Record<string, string>;
			values: Record<string, string>;
	  };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= 2048;
}

function readEntry(value: unknown): PreviewEntry | null {
	if (!isRecord(value) || !isText(value.collection) || !isText(value.id)) return null;
	return { collection: value.collection, id: value.id };
}

function readRef(value: unknown): PreviewRef | null {
	const entry = readEntry(value);
	if (!entry || !isRecord(value)) return null;
	const ref: PreviewRef = entry;
	if (isText(value.field)) ref.field = value.field;
	if (isText(value.locale)) ref.locale = value.locale;
	if (value.kind === "section") ref.kind = "section";
	return ref;
}

function readPath(value: unknown): string | null {
	return isText(value) && value.startsWith("/") && !value.startsWith("//") ? value : null;
}

/**
 * The bridge message in `event`, or null for anything that isn't one from the preview frame:
 * another window, another origin, or a malformed payload.
 */
export function readPreviewBridgeMessage(
	event: Pick<MessageEvent, "data" | "origin" | "source">,
	frame: Window | null | undefined,
	previewOrigin: string | null,
): PreviewBridgeMessage | null {
	if (!frame || event.source !== frame || !previewOrigin || event.origin !== previewOrigin) {
		return null;
	}
	const data: unknown = event.data;
	if (!isRecord(data) || data.source !== BRIDGE_SOURCE) return null;
	switch (data.type) {
		case "ready": {
			const path = readPath(data.path);
			if (!path || !Array.isArray(data.entries)) return null;
			const entries = data.entries.flatMap((entry) => readEntry(entry) ?? []);
			return { type: "ready", path, entries };
		}
		case "select": {
			const ref = readRef(data.ref);
			return ref ? { type: "select", ref } : null;
		}
		case "navigate": {
			const path = readPath(data.path);
			return path ? { type: "navigate", path } : null;
		}
		case "reorder": {
			const entry = readEntry(data);
			if (!entry || !isText(data.field) || !Array.isArray(data.keys)) return null;
			if (!data.keys.every(isText)) return null;
			return { type: "reorder", ...entry, field: data.field, keys: data.keys };
		}
		default:
			return null;
	}
}

/** Posts a message to the preview frame, at its origin only. */
export function postToPreview(
	frame: Window | null | undefined,
	previewOrigin: string | null,
	message: PreviewAdminMessage,
): void {
	if (!frame || !previewOrigin) return;
	frame.postMessage({ source: ADMIN_SOURCE, ...message }, previewOrigin);
}

/** The origin of a preview URL, or null when it can't be parsed. */
export function previewOriginOf(url: string | null): string | null {
	if (!url) return null;
	try {
		return new URL(url, window.location.href).origin;
	} catch {
		return null;
	}
}

/**
 * A blocks field's value in the order of `keys`, or null unless `keys` names every block in it
 * exactly once.
 */
export function reorderBlocks(value: unknown, keys: readonly string[]): unknown[] | null {
	if (!Array.isArray(value) || value.length !== keys.length) return null;
	const byKey = new Map<string, unknown>();
	for (const block of value) {
		if (!isRecord(block) || typeof block._key !== "string" || byKey.has(block._key)) return null;
		byKey.set(block._key, block);
	}
	const next: unknown[] = [];
	for (const key of keys) {
		const block = byKey.get(key);
		if (block === undefined) return null;
		byKey.delete(key);
		next.push(block);
	}
	return next.some((block, index) => block !== value[index]) ? next : null;
}

function addTextValues(path: string, value: unknown, into: Record<string, string>, depth: number) {
	if (typeof value === "string") {
		into[path] = value;
		return;
	}
	if (depth >= 3) return;
	if (Array.isArray(value)) {
		value.forEach((item, index) => {
			const key = isRecord(item) && typeof item._key === "string" ? item._key : String(index);
			addTextValues(`${path}.${key}`, item, into, depth + 1);
		});
		return;
	}
	if (!isRecord(value) || value._type === "block") return;
	for (const [key, child] of Object.entries(value)) {
		if (key.startsWith("_")) continue;
		addTextValues(`${path}.${key}`, child, into, depth + 1);
	}
}

/**
 * Every text value in the form by its field path: top-level text fields, and the text inside
 * blocks fields' sections (`layout.<key>.heading`, `layout.<key>.items.1.title`).
 */
export function previewTextValues(
	fields: Readonly<Record<string, { kind: string }>>,
	values: Readonly<Record<string, unknown>>,
): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [name, field] of Object.entries(fields)) {
		const value = values[name];
		if (typeof value === "string") result[name] = value;
		else if (field.kind === "blocks" && Array.isArray(value)) {
			for (const block of value) {
				if (!isRecord(block) || typeof block._key !== "string") continue;
				for (const [key, child] of Object.entries(block)) {
					if (key.startsWith("_")) continue;
					addTextValues(`${name}.${block._key}.${key}`, child, result, 0);
				}
			}
		}
	}
	return result;
}

/** The field path of the form control holding `element`, in the `?field=` link form. */
export function fieldPathOf(element: Element | null): string | null {
	const control = element?.closest<HTMLElement>('[id^="field-"]');
	if (control) return control.id.slice("field-".length) || null;
	return element?.closest<HTMLElement>("[data-editorial-field]")?.dataset.editorialField ?? null;
}

/**
 * The slug in `path` when it matches a collection's URL pattern such as `/blog/{slug}`, or null.
 * Other placeholders match one path segment each.
 */
export function matchUrlPattern(pattern: string, path: string): string | null {
	const pathname = path.split(PATH_END, 1)[0] ?? "";
	const patternParts = pattern.split("/").filter(Boolean);
	const pathParts = pathname.split("/").filter(Boolean);
	if (patternParts.length !== pathParts.length) return null;
	let slug: string | null = null;
	for (const [index, part] of patternParts.entries()) {
		const actual = pathParts[index] ?? "";
		if (part === "{slug}") {
			try {
				slug = decodeURIComponent(actual);
			} catch {
				return null;
			}
		} else if (!PLACEHOLDER.test(part) && part !== actual) {
			return null;
		}
	}
	return slug;
}
