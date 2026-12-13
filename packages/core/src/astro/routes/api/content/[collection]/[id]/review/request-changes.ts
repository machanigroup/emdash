/**
 * Send an entry back to its author with the changes it needs
 *
 * POST /_emdash/api/content/{collection}/{id}/review/request-changes
 *
 * JSON body: { reason: string, _rev?: string }. The reason opens an editorial
 * comment thread on the entry.
 */

import type { APIRoute } from "astro";

import { requireEditorialPerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReviewRequestChanges } from "#api/handlers/review.js";
import { isParseError, parseBody } from "#api/parse.js";
import { reviewRequestChangesBody } from "#api/schemas.js";

import {
	queueReviewNotifications,
	reviewInbox,
} from "../../../../../../../review/notifications.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, request, locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requireEditorialPerm(user);
	if (denied) return denied;
	const body = await parseBody(request, reviewRequestChangesBody);
	if (isParseError(body)) return body;

	const { result, event } = await handleReviewRequestChanges(
		emdash.db,
		user!,
		{
			collection: params.collection!,
			id: params.id!,
			locale: url.searchParams.get("locale") || undefined,
		},
		body,
	);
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
