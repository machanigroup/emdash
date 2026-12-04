/**
 * Entries waiting for the signed-in user's review
 *
 * GET /_emdash/api/reviews?limit=50
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReviewQueue } from "#api/handlers/review.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { reviewQueueQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;
	const query = parseQuery(url, reviewQueueQuery);
	if (isParseError(query)) return query;

	return unwrapResult(await handleReviewQueue(emdash.db, user!, query));
};
