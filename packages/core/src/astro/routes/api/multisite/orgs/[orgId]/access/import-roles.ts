/**
 * POST /_emdash/api/multisite/orgs/:orgId/access/import-roles - copy the organization's custom-role assignments into grants
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleImportCustomRoles } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const POST: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	return unwrapResult(await handleImportCustomRoles(multiSite.ctx, multiSite.actor, params.orgId));
};
