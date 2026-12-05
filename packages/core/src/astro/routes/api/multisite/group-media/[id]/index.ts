/**
 * GET    /_emdash/api/multisite/group-media/:id - one asset (?siteId= for a site's picker)
 * PATCH  /_emdash/api/multisite/group-media/:id - edit its details
 * DELETE /_emdash/api/multisite/group-media/:id - delete it, unless a site uses it
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { groupLibraryRequest } from "#api/group-media-route.js";
import {
	handleGroupMediaDelete,
	handleGroupMediaGet,
	handleGroupMediaUpdate,
} from "#api/handlers/group-media.js";
import { isParseError, parseBody } from "#api/parse.js";
import { groupMediaUpdateBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ locals, request, params, url }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.id) return apiError("MISSING_PARAM", "Missing asset id", 400);
	return unwrapResult(
		await handleGroupMediaGet(
			group.deps,
			group.actor,
			params.id,
			url.searchParams.get("siteId") ?? undefined,
		),
	);
};

export const PATCH: APIRoute = async ({ locals, request, params }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.id) return apiError("MISSING_PARAM", "Missing asset id", 400);
	const body = await parseBody(request, groupMediaUpdateBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleGroupMediaUpdate(group.deps, group.actor, params.id, body));
};

export const DELETE: APIRoute = async ({ locals, request, params }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.id) return apiError("MISSING_PARAM", "Missing asset id", 400);
	return unwrapResult(await handleGroupMediaDelete(group.deps, group.actor, params.id));
};
