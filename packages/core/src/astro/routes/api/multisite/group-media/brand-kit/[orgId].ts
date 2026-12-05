/**
 * GET /_emdash/api/multisite/group-media/brand-kit/:orgId - a company's brand kit
 * PUT /_emdash/api/multisite/group-media/brand-kit/:orgId - replace its colours and fonts
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { groupLibraryRequest } from "#api/group-media-route.js";
import { handleGetBrandKit, handleSaveBrandKit } from "#api/handlers/group-media.js";
import { isParseError, parseBody } from "#api/parse.js";
import { brandKitBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ locals, request, params }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing company id", 400);
	return unwrapResult(await handleGetBrandKit(group.deps, group.actor, params.orgId));
};

export const PUT: APIRoute = async ({ locals, request, params }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing company id", 400);
	const body = await parseBody(request, brandKitBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleSaveBrandKit(group.deps, group.actor, params.orgId, body));
};
