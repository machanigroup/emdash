import { Role, type RoleLevel } from "@emdash-cms/auth";

/** What a custom role can do on a collection. Every action also lets the person open the collection. */
export const COLLECTION_ACTIONS = [
	"view",
	"create",
	"edit",
	"publish",
	"delete",
	"approve",
] as const;
export type CollectionAction = (typeof COLLECTION_ACTIONS)[number];

export const MEDIA_ACCESS = ["none", "upload", "manage"] as const;
export type MediaAccess = (typeof MEDIA_ACCESS)[number];

export const SETTINGS_ACCESS = ["none", "view"] as const;
export type SettingsAccess = (typeof SETTINGS_ACCESS)[number];

/** The collection key of a grant that covers every collection. */
export const ALL_COLLECTIONS = "*";

/**
 * What the custom roles a person holds on a site allow, merged: the union of
 * their collection grants, and the widest media and settings access.
 */
export interface CustomAccess {
	roles: Array<{ id: string; name: string }>;
	/** Actions per collection slug; "*" applies to every collection. */
	collections: Record<string, CollectionAction[]>;
	media: MediaAccess;
	settings: SettingsAccess;
}

/** What a request asks to do to a collection. "write" is saving an entry: edit for anyone's, create for one's own drafts. */
export type CollectionRequest = CollectionAction | "write";

export function isCollectionAction(value: string): value is CollectionAction {
	return (COLLECTION_ACTIONS as readonly string[]).includes(value);
}

export function isMediaAccess(value: string): value is MediaAccess {
	return (MEDIA_ACCESS as readonly string[]).includes(value);
}

export function isSettingsAccess(value: string): value is SettingsAccess {
	return (SETTINGS_ACCESS as readonly string[]).includes(value);
}

/** The actions the access allows on a collection, including grants on every collection. */
export function collectionActions(
	access: CustomAccess,
	collection: string,
): ReadonlySet<CollectionAction> {
	return new Set([
		...(access.collections[collection] ?? []),
		...(access.collections[ALL_COLLECTIONS] ?? []),
	]);
}

/** Whether the person can open the collection at all. */
export function canViewCollection(access: CustomAccess, collection: string): boolean {
	return collectionActions(access, collection).size > 0;
}

/**
 * The built-in role level that performs a request on a collection for a
 * person with custom access, or null when the role doesn't allow it. Routes
 * then check their usual permissions against that level, so the level must
 * never allow more than the grant: publishing, deleting, approving and editing
 * anyone's entries need Editor, while creating and editing one's own drafts
 * need only Contributor.
 */
export function levelForCollection(
	access: CustomAccess,
	collection: string,
	request: CollectionRequest,
): RoleLevel | null {
	const actions = collectionActions(access, collection);
	if (actions.size === 0) return null;
	switch (request) {
		case "view":
			return Role.CONTRIBUTOR;
		case "create":
			if (!actions.has("create")) return null;
			return actions.has("publish") && actions.has("edit") ? Role.EDITOR : Role.CONTRIBUTOR;
		case "write":
			if (actions.has("edit")) return Role.EDITOR;
			return actions.has("create") ? Role.CONTRIBUTOR : null;
		case "edit":
		case "publish":
		case "delete":
		case "approve":
			return actions.has(request) ? Role.EDITOR : null;
	}
}

/** The level for media requests: reading for everyone, uploading, or managing anyone's files. */
export function levelForMedia(access: CustomAccess, write: boolean): RoleLevel | null {
	if (!write) return Role.SUBSCRIBER;
	if (access.media === "manage") return Role.EDITOR;
	if (access.media === "upload") return Role.AUTHOR;
	return null;
}

/**
 * The level for everything that isn't a collection, media or settings:
 * Contributor when the role opens any collection, so the dashboard and
 * notifications work, otherwise Subscriber.
 */
export function baseLevel(access: CustomAccess): RoleLevel {
	return Object.values(access.collections).some((actions) => actions.length > 0)
		? Role.CONTRIBUTOR
		: Role.SUBSCRIBER;
}

/**
 * The highest built-in level any part of the access needs. The site's copy of
 * the account holds it, so API tokens are clamped as for a built-in role;
 * each request is then narrowed with levelForRequest.
 */
export function ceilingLevel(access: CustomAccess): RoleLevel {
	let level: RoleLevel = baseLevel(access);
	const raise = (next: RoleLevel | null) => {
		if (next !== null && next > level) level = next;
	};
	for (const collection of Object.keys(access.collections)) {
		for (const request of COLLECTION_ACTIONS)
			raise(levelForCollection(access, collection, request));
	}
	raise(levelForMedia(access, true));
	if (access.settings === "view") raise(Role.EDITOR);
	return level;
}

const API_PREFIX = "/_emdash/api/";
const PUBLISH_ACTIONS = new Set(["publish", "unpublish", "schedule"]);
const VIEW_ACTIONS = new Set([
	"threads",
	"preview-url",
	"compare",
	"revisions",
	"room",
	"references",
]);

/** What a content request below `/content/{collection}/` asks of its collection; `rest` is the path after the collection. */
export function collectionRequest(rest: string[], method: string): CollectionRequest {
	const read = method === "GET" || method === "HEAD";
	const [id, sub, subAction] = rest;
	if (!id || id === "trash" || id === "authors") return read ? "view" : "create";
	if (!sub) {
		if (read) return "view";
		return method === "DELETE" ? "delete" : "write";
	}
	if (read) return "view";
	if (sub === "review") return subAction === "submit" ? "write" : "approve";
	if (sub === "permanent") return "delete";
	if (PUBLISH_ACTIONS.has(sub)) return "publish";
	if (VIEW_ACTIONS.has(sub)) return "view";
	if (sub === "duplicate") return "create";
	return "write";
}

export function safeDecode(segment: string): string {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

/**
 * The built-in role level a request runs with for a person whose site role is
 * custom, or null to refuse it. Content requests are narrowed to what the role
 * grants on their collection, media and settings requests to the role's media
 * and settings access, and everything else to baseLevel.
 */
export function levelForRequest(
	access: CustomAccess,
	pathname: string,
	method: string,
): RoleLevel | null {
	const upper = method.toUpperCase();
	const read = upper === "GET" || upper === "HEAD";
	if (!pathname.startsWith(API_PREFIX)) return baseLevel(access);
	const [area, ...rest] = pathname
		.slice(API_PREFIX.length)
		.split("/")
		.filter(Boolean)
		.map(safeDecode);
	if (area === "content" && rest[0]) {
		return levelForCollection(access, rest[0], collectionRequest(rest.slice(1), upper));
	}
	if (area === "media") return levelForMedia(access, !read);
	if (area === "settings" || area === "schema") {
		if (!read) return null;
		return access.settings === "view" ? Role.EDITOR : baseLevel(access);
	}
	return baseLevel(access);
}

/** MCP content tools and what each asks of its collection. */
export const MCP_COLLECTION_TOOLS: Readonly<Record<string, CollectionRequest>> = {
	content_list: "view",
	content_get: "view",
	content_compare: "view",
	content_list_trashed: "view",
	content_translations: "view",
	revision_list: "view",
	content_create: "create",
	content_duplicate: "create",
	content_update: "write",
	content_discard_draft: "write",
	content_restore: "write",
	revision_restore: "write",
	content_publish: "publish",
	content_unpublish: "publish",
	content_schedule: "publish",
	content_unschedule: "publish",
	content_delete: "delete",
	content_permanent_delete: "delete",
};

const MCP_SETTINGS_READ_TOOLS = new Set([
	"settings_get",
	"schema_list_collections",
	"schema_get_collection",
]);

/**
 * The level an MCP tool call runs with for a person whose site role is
 * custom, or null to refuse it. A content tool is narrowed to its collection
 * and refused without one; a media tool to the role's media access; any other
 * tool naming a collection the role can't open is refused, and the rest run
 * at baseLevel, where tools that need more are refused by their own checks.
 */
export function levelForMcpTool(
	access: CustomAccess,
	tool: string,
	args: unknown,
): RoleLevel | null {
	const collection =
		args && typeof args === "object" && "collection" in args && typeof args.collection === "string"
			? args.collection
			: null;
	const request = MCP_COLLECTION_TOOLS[tool];
	if (request) return collection ? levelForCollection(access, collection, request) : null;
	if (collection && !canViewCollection(access, collection)) return null;
	if (MCP_SETTINGS_READ_TOOLS.has(tool)) {
		return access.settings === "view" ? Role.EDITOR : baseLevel(access);
	}
	if (tool.startsWith("media_")) {
		return levelForMedia(access, tool !== "media_list" && tool !== "media_get");
	}
	return baseLevel(access);
}
