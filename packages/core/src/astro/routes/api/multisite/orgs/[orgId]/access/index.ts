/**
 * GET /_emdash/api/multisite/orgs/:orgId/access - the organization's resource grants, paged
 * POST /_emdash/api/multisite/orgs/:orgId/access - grant a member or team a relation on a resource
 * DELETE /_emdash/api/multisite/orgs/:orgId/access - revoke a grant
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import {
	handleGrantAccess,
	handleListAccess,
	handleRevokeAccess,
} from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { accessListQuery, accessTupleBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ params, url, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const query = parseQuery(url, accessListQuery);
	if (isParseError(query)) return query;
	const response = unwrapResult(
		await handleListAccess(multiSite.ctx, multiSite.actor, params.orgId, query),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};

export const POST: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, accessTupleBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleGrantAccess(multiSite.ctx, multiSite.actor, params.orgId, body));
};

export const DELETE: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, accessTupleBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleRevokeAccess(multiSite.ctx, multiSite.actor, params.orgId, body));
};
