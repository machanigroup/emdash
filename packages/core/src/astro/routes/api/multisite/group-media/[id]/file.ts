/**
 * PUT /_emdash/api/multisite/group-media/:id/file - replace the file, keeping its URL (multipart)
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { groupLibraryRequest, readUploadedFile } from "#api/group-media-route.js";
import { handleGroupMediaReplace } from "#api/handlers/group-media.js";

export const PUT: APIRoute = async ({ locals, request, params }) => {
	const group = groupLibraryRequest(locals, "admin", request, createStorage);
	if (group instanceof Response) return group;
	if (!params.id) return apiError("MISSING_PARAM", "Missing asset id", 400);
	const upload = await readUploadedFile(request, group.deps.maxUploadSize);
	if (upload instanceof Response) return upload;
	return unwrapResult(
		await handleGroupMediaReplace(group.deps, group.actor, params.id, upload.file),
	);
};
