/**
 * GET /_emdash/api/multisite/orgs/:orgId/collections - the collections of the organization's active sites, for the role form
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleListOrgCollections } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const GET: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	return unwrapResult(await handleListOrgCollections(multiSite.ctx, multiSite.actor, params.orgId));
};
