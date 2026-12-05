/**
 * What needs the signed-in person's attention on this site: tasks assigned
 * to them, unread mentions, entries waiting for their review, and their drafts
 *
 * GET /_emdash/api/for-me?limit=20&tasks=open
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleForMe } from "#api/handlers/for-me.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { forMeQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;
	const query = parseQuery(url, forMeQuery);
	if (isParseError(query)) return query;

	const response = unwrapResult(
		await handleForMe(emdash.db, user!, { limit: query.limit, tasks: query.tasks }),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
