/**
 * GET /_emdash/api/multisite/group-media/:id/usage - the sites and entries that use an asset
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { groupLibraryRequest } from "#api/group-media-route.js";
import { handleGroupMediaUsage } from "#api/handlers/group-media.js";

export const GET: APIRoute = async ({ locals, request, params }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.id) return apiError("MISSING_PARAM", "Missing asset id", 400);
	return unwrapResult(await handleGroupMediaUsage(group.deps, group.actor, params.id));
};
