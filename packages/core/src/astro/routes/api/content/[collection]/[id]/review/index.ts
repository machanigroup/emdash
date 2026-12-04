/**
 * Review status of an entry
 *
 * GET /_emdash/api/content/{collection}/{id}/review
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReviewGet } from "#api/handlers/review.js";

export const prerender = false;

export const GET: APIRoute = async ({ params, locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	return unwrapResult(
		await handleReviewGet(emdash.db, user!, {
			collection: params.collection!,
			id: params.id!,
			locale: url.searchParams.get("locale") || undefined,
		}),
	);
};
