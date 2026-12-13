/**
 * Submit an entry's current draft for review
 *
 * POST /_emdash/api/content/{collection}/{id}/review/submit
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReviewSubmit } from "#api/handlers/review.js";

import {
	queueReviewNotifications,
	reviewInbox,
} from "../../../../../../../review/notifications.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, request, locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	const { result, event } = await handleReviewSubmit(emdash.db, user!, {
		collection: params.collection!,
		id: params.id!,
		locale: url.searchParams.get("locale") || undefined,
	});
	if (event) {
		queueReviewNotifications(
			{
				db: emdash.db,
				email: emdash.email,
				request,
				config: emdash.config,
				inbox: reviewInbox(emdash.db),
			},
			event,
		);
	}
	return unwrapResult(result);
};
