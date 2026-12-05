/**
 * GET  /_emdash/api/multisite/group-media - list and search the Group library
 * POST /_emdash/api/multisite/group-media - add a file (multipart)
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { groupLibraryRequest, readUploadedFile } from "#api/group-media-route.js";
import { handleGroupMediaList, handleGroupMediaUpload } from "#api/handlers/group-media.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { groupMediaListQuery, groupMediaUploadForm } from "#api/schemas.js";

export const GET: APIRoute = async ({ locals, request, url }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	const query = parseQuery(url, groupMediaListQuery);
	if (isParseError(query)) return query;
	return unwrapResult(
		await handleGroupMediaList(group.deps, group.actor, {
			...query,
			expired: query.expired === "1",
		}),
	);
};

export const POST: APIRoute = async ({ locals, request }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	const upload = await readUploadedFile(request, group.deps.maxUploadSize);
	if (upload instanceof Response) return upload;
	const fields = groupMediaUploadForm.safeParse({
		orgId: upload.form.get("orgId") || undefined,
		brandRole: upload.form.get("brandRole") || undefined,
	});
	if (!fields.success) return apiError("VALIDATION_ERROR", "Invalid request data", 400);
	return unwrapResult(
		await handleGroupMediaUpload(group.deps, group.actor, { ...upload.file, ...fields.data }),
		201,
	);
};
