/**
 * The signed-in person's notifications on this site
 *
 * GET /_emdash/api/notifications - Newest first, with the unread count
 */

import type { APIRoute } from "astro";

import { requireEditorialPerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleNotificationList } from "#api/handlers/notifications.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { notificationListQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requireEditorialPerm(user);
	if (denied) return denied;
	const query = parseQuery(url, notificationListQuery);
	if (isParseError(query)) return query;

	return unwrapResult(await handleNotificationList(emdash.db, user!.id, query));
};
