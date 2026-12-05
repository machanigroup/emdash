/**
 * GET /_emdash/api/multisite/orgs - organizations the user can see; `cursor`, `limit` or `search` returns one page
 * POST /_emdash/api/multisite/orgs - create an organization (deployment Admins)
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { handleCreateOrg, handleListOrgs } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { orgCreateBody, orgListQuery } from "#api/schemas.js";

export const GET: APIRoute = async ({ url, locals }) => {
	const request = multiSiteRequest(locals, "multisite:read");
	if (request instanceof Response) return request;
	const query = parseQuery(url, orgListQuery);
	if (isParseError(query)) return query;
	return unwrapResult(await handleListOrgs(request.ctx, request.actor, query));
};

export const POST: APIRoute = async ({ request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:sites");
	if (multiSite instanceof Response) return multiSite;
	const body = await parseBody(request, orgCreateBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleCreateOrg(multiSite.ctx, multiSite.actor, body), 201);
};
