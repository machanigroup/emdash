/**
 * GET /_emdash/api/multisite/for-me?limit=20&tasks=open
 *
 * What needs the signed-in person's attention on every site they belong to,
 * one section per site. Sites they don't belong to are never read.
 */

import type { APIRoute } from "astro";

import { unwrapResult } from "#api/error.js";
import { handleForMeAcrossSites } from "#api/handlers/for-me.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { forMeQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url, request }) => {
	const scoped = multiSiteRequest(locals, "admin", request);
	if (scoped instanceof Response) return scoped;
	const query = parseQuery(url, forMeQuery);
	if (isParseError(query)) return query;

	const response = unwrapResult(
		await handleForMeAcrossSites(scoped.ctx, scoped.actor, {
			limit: query.limit,
			tasks: query.tasks,
		}),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
