/**
 * GET /_emdash/api/multisite/group-media/overview - what the viewer can do, companies, tags and brand admins
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { groupLibraryRequest } from "#api/group-media-route.js";
import { handleGroupLibraryOverview } from "#api/handlers/group-media.js";

export const GET: APIRoute = async ({ locals, request }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	return unwrapResult(await handleGroupLibraryOverview(group.deps, group.actor));
};
