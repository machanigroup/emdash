/**
 * Marks the signed-in person's notifications read
 *
 * POST /_emdash/api/notifications/read - { ids } | { threadId } | { all: true }
 */

import type { APIRoute } from "astro";

import { requireEditorialPerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleNotificationsRead } from "#api/handlers/notifications.js";
import { isParseError, parseBody } from "#api/parse.js";
import { notificationsReadBody } from "#api/schemas.js";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requireEditorialPerm(user);
	if (denied) return denied;
	const body = await parseBody(request, notificationsReadBody);
	if (isParseError(body)) return body;

	return unwrapResult(await handleNotificationsRead(emdash.db, user!.id, body));
};
