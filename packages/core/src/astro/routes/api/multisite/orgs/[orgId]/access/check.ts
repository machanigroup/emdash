/**
 * GET /_emdash/api/multisite/orgs/:orgId/access/check - whether a person has a relation on a resource, with the path that explains it
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleCheckAccess } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { accessCheckQuery } from "#api/schemas.js";

export const GET: APIRoute = async ({ params, url, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const query = parseQuery(url, accessCheckQuery);
	if (isParseError(query)) return query;
	const response = unwrapResult(
		await handleCheckAccess(multiSite.ctx, multiSite.actor, params.orgId, query),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
