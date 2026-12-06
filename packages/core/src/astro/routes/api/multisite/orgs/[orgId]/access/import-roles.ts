/**
 * GET /_emdash/api/multisite/orgs/:orgId/access/import-roles - what the organization's custom-role assignments would map to as resource access relations, and the gaps
 *
 * Report only: nothing is written, and custom roles stay in force.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleImportCustomRoles } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const GET: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const response = unwrapResult(
		await handleImportCustomRoles(multiSite.ctx, multiSite.actor, params.orgId),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
