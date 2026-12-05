/**
 * POST   /_emdash/api/multisite/group-media/admins - name a brand admin by email
 * DELETE /_emdash/api/multisite/group-media/admins?userId= - remove one
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { groupLibraryRequest } from "#api/group-media-route.js";
import { handleAddBrandAdmin, handleRemoveBrandAdmin } from "#api/handlers/group-media.js";
import { isParseError, parseBody } from "#api/parse.js";
import { brandAdminBody } from "#api/schemas.js";

export const POST: APIRoute = async ({ locals, request }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	const body = await parseBody(request, brandAdminBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleAddBrandAdmin(group.deps, group.actor, body.email));
};

export const DELETE: APIRoute = async ({ locals, request, url }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	const userId = url.searchParams.get("userId");
	if (!userId) return apiError("MISSING_PARAM", "Missing user id", 400);
	return unwrapResult(await handleRemoveBrandAdmin(group.deps, group.actor, userId));
};
