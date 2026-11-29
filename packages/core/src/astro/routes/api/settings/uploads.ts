/**
 * Upload rules for this site
 *
 * GET /_emdash/api/settings/uploads - Allowed file types and size limits per type
 * PUT /_emdash/api/settings/uploads - Replace them
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, handleError, unwrapResult } from "#api/error.js";
import { handleUploadPolicyGet, handleUploadPolicyUpdate } from "#api/handlers/upload-policy.js";
import { isParseError, parseBody } from "#api/parse.js";
import { DEFAULT_MAX_UPLOAD_SIZE, uploadPolicyBody } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "settings:manage");
	if (denied) return denied;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);

	try {
		const result = await handleUploadPolicyGet(
			emdash.db,
			emdash.config.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
		);
		return unwrapResult(result);
	} catch (error) {
		return handleError(error, "Failed to read upload rules", "UPLOAD_POLICY_READ_ERROR");
	}
};

export const PUT: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "settings:manage");
	if (denied) return denied;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);

	try {
		const body = await parseBody(request, uploadPolicyBody);
		if (isParseError(body)) return body;
		const result = await handleUploadPolicyUpdate(
			emdash.db,
			emdash.config.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
			body,
		);
		return unwrapResult(result);
	} catch (error) {
		return handleError(error, "Failed to save upload rules", "UPLOAD_POLICY_UPDATE_ERROR");
	}
};
