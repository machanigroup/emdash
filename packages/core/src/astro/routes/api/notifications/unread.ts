/**
 * How many of the signed-in person's notifications on this site are unread
 *
 * GET /_emdash/api/notifications/unread
 */

import type { APIRoute } from "astro";

import { requireEditorialPerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleNotificationUnreadCount } from "#api/handlers/notifications.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requireEditorialPerm(user);
	if (denied) return denied;

	return unwrapResult(await handleNotificationUnreadCount(emdash.db, user!.id));
};
