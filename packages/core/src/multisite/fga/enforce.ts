import { Role, type RoleLevel } from "@emdash-cms/auth";
import { type Kysely, sql } from "kysely";

import {
	type CollectionRequest,
	collectionRequest,
	MCP_COLLECTION_TOOLS,
	safeDecode,
} from "../custom-access.js";
import type { FgaEvaluator } from "./evaluator.js";
import { type FgaObject, isObjectId } from "./model.js";

/** The relation each kind of content request needs on its entry or collection. */
export const REQUEST_RELATIONS: Readonly<Record<CollectionRequest, string>> = {
	view: "viewer",
	create: "creator",
	write: "editor",
	edit: "editor",
	publish: "publisher",
	delete: "deleter",
	approve: "approver",
};

/** A content request on one resource: the entry when the request names one, otherwise its collection. */
export interface ResourceRequest {
	object: FgaObject;
	collection: FgaObject;
	request: CollectionRequest;
	/** The collection and the identifier the request names, when it acts on one entry. */
	entry?: { collection: string; identifier: string };
}

const API_PREFIX = "/_emdash/api/";
const COLLECTION_SLUG = /^[a-z][a-z0-9_]{0,62}$/;
/** Segments after the collection that aren't entry ids. */
const COLLECTION_ROUTES = new Set(["trash", "authors"]);
/**
 * The routes below `/content/{collection}/{id}/` that act on that entry
 * only, and that a grant may therefore open. Anything else below an entry,
 * such as a plugin's editor extension routes (`plugin-extensions`), which can
 * reach beyond the entry, keeps the person's role check only: unknown means
 * no grant-based access. `terms` is left out because it assigns terms across
 * the entry's whole translation group, which a grant on one entry doesn't name.
 */
export const ENTRY_ROUTES: ReadonlySet<string> = new Set([
	"compare",
	"discard-draft",
	"duplicate",
	"lock",
	"permanent",
	"preview-url",
	"publish",
	"references",
	"release",
	"restore",
	"review",
	"revisions",
	"room",
	"schedule",
	"threads",
	"translations",
	"unpublish",
]);

/** The resource for a content request on one collection, and one entry when `entryId` is set. */
export function resourceFor(
	siteId: string,
	collection: string,
	entryId: string | null,
	request: CollectionRequest,
): ResourceRequest | null {
	if (!COLLECTION_SLUG.test(collection)) return null;
	const collectionObject: FgaObject = { type: "collection", id: `${siteId}/${collection}` };
	if (!isObjectId("collection", collectionObject.id)) return null;
	// Creating is done in a collection, even when copying an entry.
	if (!entryId || request === "create") {
		return { object: collectionObject, collection: collectionObject, request };
	}
	const entry: FgaObject = { type: "entry", id: `${siteId}/${collection}/${entryId}` };
	if (!isObjectId("entry", entry.id)) return null;
	return {
		object: entry,
		collection: collectionObject,
		request,
		entry: { collection, identifier: entryId },
	};
}

const ULID = /^[0-9A-Z]{26}$/;

/**
 * Whether content routes open the entry whose ID is exactly `identifier`.
 * Routes look an entry up by ID or slug, slug first for anything that isn't
 * ULID-shaped, so an identifier that is also another entry's slug opens that
 * entry instead. Grants name entries by ID, so they only apply when the
 * identifier can't mean any other entry.
 */
export async function opensEntryById<DB>(
	db: Kysely<DB>,
	collection: string,
	identifier: string,
): Promise<boolean> {
	if (!COLLECTION_SLUG.test(collection)) return false;
	try {
		const { rows } = await sql<{ id: string }>`
			SELECT id FROM ${sql.table(`ec_${collection}`)} WHERE id = ${identifier} OR slug = ${identifier}
		`.execute(db);
		if (!rows.some((row) => row.id === identifier)) return false;
		return ULID.test(identifier) || rows.every((row) => row.id === identifier);
	} catch {
		// No such collection table.
		return false;
	}
}

/** The resource a REST request on a site acts on, or null when it isn't a content request. */
export function resourceForRequest(
	siteId: string,
	pathname: string,
	method: string,
): ResourceRequest | null {
	if (!pathname.startsWith(API_PREFIX)) return null;
	const [area, collection, ...rest] = pathname
		.slice(API_PREFIX.length)
		.split("/")
		.filter(Boolean)
		.map(safeDecode);
	if (area !== "content" || !collection) return null;
	const [first, sub] = rest;
	const entryId = first && !COLLECTION_ROUTES.has(first) ? first : null;
	if (entryId && sub !== undefined && !ENTRY_ROUTES.has(sub)) return null;
	if (!entryId && first && rest.length > 1) return null;
	const upper = method.toUpperCase();
	return resourceFor(siteId, collection, entryId, entryRequest(rest, upper));
}

/**
 * What a content request asks of the entry or collection a tuple is checked
 * on. As for custom roles, except that writing below an entry (comment
 * threads, the co-editing room, recovery revisions) needs edit rather than
 * view: a view grant only lets its holder read. Asking for a preview link
 * stays a read.
 */
function entryRequest(rest: string[], method: string): CollectionRequest {
	const request = collectionRequest(rest, method);
	const sub = rest[1];
	const read = method === "GET" || method === "HEAD";
	if (request === "view" && !read && sub !== undefined && sub !== "preview-url") return "edit";
	return request;
}

/** The resource an MCP content tool acts on, or null for other tools. */
export function resourceForMcpTool(
	siteId: string,
	tool: string,
	args: unknown,
): ResourceRequest | null {
	const request = MCP_COLLECTION_TOOLS[tool];
	if (!request || !args || typeof args !== "object") return null;
	const collection =
		"collection" in args && typeof args.collection === "string" ? args.collection : null;
	if (!collection) return null;
	const id = "id" in args && typeof args.id === "string" ? args.id : null;
	return resourceFor(siteId, collection, id, request);
}

/**
 * The built-in level a person's tuples give them for a content request, or
 * null when the tuples don't allow it. As with custom roles, routes then
 * check their usual permissions against the level, so it never allows more
 * than the relation: viewing runs as Contributor, creating as Contributor
 * unless the person may also publish in the collection, and everything else
 * as Editor, which only reaches the one entry or collection checked.
 */
export async function resourceLevel(
	evaluator: FgaEvaluator,
	userId: string,
	target: ResourceRequest,
): Promise<RoleLevel | null> {
	const relation = REQUEST_RELATIONS[target.request];
	if (!(await evaluator.check(userId, relation, target.object))) return null;
	if (target.request === "view") return Role.CONTRIBUTOR;
	if (target.request === "create") {
		return (await evaluator.check(userId, "publisher", target.collection))
			? Role.EDITOR
			: Role.CONTRIBUTOR;
	}
	return Role.EDITOR;
}

/**
 * Combines what a person's role allows for a request with what their tuples
 * allow: the higher level, or null when neither allows it. Tuples only ever
 * add access.
 */
export function widenLevel(
	roleLevel: RoleLevel | null,
	tupleLevel: RoleLevel | null,
): RoleLevel | null {
	if (roleLevel === null) return tupleLevel;
	if (tupleLevel === null) return roleLevel;
	return tupleLevel > roleLevel ? tupleLevel : roleLevel;
}

/** The evaluator for a site's requests, when resource access is on. */
export interface ResourceAccess {
	siteId: string;
	evaluator: () => FgaEvaluator;
	/** Whether the identifier opens the entry with exactly that ID (see `opensEntryById`). */
	opensEntry: (collection: string, identifier: string) => Promise<boolean>;
}

/**
 * Kept for a request whose level a person's tuples raised, so the route can
 * check the parts of the request that reach beyond the relation the tuples
 * were checked for, such as changing the entry's status or links that change
 * other entries. Routes keep their usual checks for everyone else.
 */
export interface GrantedAccess {
	/** The level the person's role alone gives a request on a collection, or null. */
	roleLevel: (collection: string, request: CollectionRequest) => RoleLevel | null;
	/** Whether the person's tuples give the relation on the entry with exactly this ID. */
	hasOnEntry: (collection: string, entryId: string, relation: string) => Promise<boolean>;
}

/** The granted access for a person on the site `access` evaluates. */
export function grantedAccess(
	access: ResourceAccess,
	userId: string,
	roleLevel: GrantedAccess["roleLevel"],
): GrantedAccess {
	return {
		roleLevel,
		async hasOnEntry(collection, entryId, relation) {
			const resource = resourceFor(access.siteId, collection, entryId, "view");
			if (!resource?.entry) return false;
			try {
				return await access.evaluator().check(userId, relation, resource.object);
			} catch (error) {
				console.error("[emdash:multisite] checking resource access failed:", error);
				return false;
			}
		},
	};
}

/**
 * The level a person's tuples add for a request, or null when they add
 * nothing: resource access is off, the request isn't on content, the role
 * already runs as Editor or above, the tuples don't allow it, the request
 * names an entry by anything but its exact ID, or reading the tuples failed.
 */
export async function tupleLevelFor(
	access: ResourceAccess | undefined,
	userId: string,
	roleLevel: RoleLevel | null,
	target: (siteId: string) => ResourceRequest | null,
): Promise<RoleLevel | null> {
	if (!access) return null;
	if (roleLevel !== null && roleLevel >= Role.EDITOR) return null;
	const resource = target(access.siteId);
	if (!resource) return null;
	try {
		const level = await resourceLevel(access.evaluator(), userId, resource);
		if (level === null || !resource.entry) return level;
		const { collection, identifier } = resource.entry;
		return (await access.opensEntry(collection, identifier)) ? level : null;
	} catch (error) {
		console.error("[emdash:multisite] checking resource access failed:", error);
		return null;
	}
}
