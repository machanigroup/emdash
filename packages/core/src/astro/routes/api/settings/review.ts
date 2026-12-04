/**
 * Review rules for this site
 *
 * GET /_emdash/api/settings/review - Approvals required, who may approve, self-approval
 * PUT /_emdash/api/settings/review - Replace them
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReviewSettingsGet, handleReviewSettingsUpdate } from "#api/handlers/review.js";
import { isParseError, parseBody } from "#api/parse.js";
import { reviewSettingsBody } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "settings:manage");
	if (denied) return denied;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);

	return unwrapResult(await handleReviewSettingsGet(emdash.db));
};

export const PUT: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "settings:manage");
	if (denied) return denied;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const body = await parseBody(request, reviewSettingsBody);
	if (isParseError(body)) return body;

	return unwrapResult(await handleReviewSettingsUpdate(emdash.db, user!, body));
};
