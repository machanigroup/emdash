/**
 * GET /_emdash/api/multisite/notifications?limit=20&status=all
 *
 * The signed-in person's latest notifications on every site where they have
 * editorial access, one section per site with its unread count. Sites they
 * don't belong to are never read.
 */

import type { APIRoute } from "astro";

import { unwrapResult } from "#api/error.js";
import { handleNotificationsAcrossSites } from "#api/handlers/notifications.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { multisiteNotificationsQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url, request }) => {
	const scoped = multiSiteRequest(locals, "admin", request);
	if (scoped instanceof Response) return scoped;
	const query = parseQuery(url, multisiteNotificationsQuery);
	if (isParseError(query)) return query;

	const response = unwrapResult(
		await handleNotificationsAcrossSites(scoped.ctx, scoped.actor, {
			limit: query.limit,
			status: query.status,
		}),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
