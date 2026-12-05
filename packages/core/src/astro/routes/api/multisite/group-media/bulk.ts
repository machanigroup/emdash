/**
 * POST /_emdash/api/multisite/group-media/bulk - apply the same changes to several assets
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { groupLibraryRequest } from "#api/group-media-route.js";
import { handleGroupMediaBulkUpdate } from "#api/handlers/group-media.js";
import { isParseError, parseBody } from "#api/parse.js";
import { groupMediaBulkBody } from "#api/schemas.js";

export const POST: APIRoute = async ({ locals, request }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	const body = await parseBody(request, groupMediaBulkBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleGroupMediaBulkUpdate(group.deps, group.actor, body));
};
