/**
 * GET /_emdash/api/media/crop-presets - the shapes editors crop images to
 * PUT /_emdash/api/media/crop-presets - replace them (site settings)
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleCropPresetList, handleCropPresetReplace } from "#api/handlers/crop-presets.js";
import { isParseError, parseBody } from "#api/parse.js";
import { cropPresetsBody } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "media:read");
	if (denied) return denied;
	if (!emdash) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	return unwrapResult(await handleCropPresetList(emdash.db));
};

export const PUT: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "settings:manage");
	if (denied) return denied;
	if (!emdash) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const body = await parseBody(request, cropPresetsBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleCropPresetReplace(emdash.db, body.items));
};
