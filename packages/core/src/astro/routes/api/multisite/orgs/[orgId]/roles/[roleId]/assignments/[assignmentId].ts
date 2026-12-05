/**
 * DELETE /_emdash/api/multisite/orgs/:orgId/roles/:roleId/assignments/:assignmentId - take the role back
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleUnassignRole } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const DELETE: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.roleId || !params.assignmentId)
		return apiError("MISSING_PARAM", "Missing organization, role or assignment id", 400);
	return unwrapResult(
		await handleUnassignRole(
			multiSite.ctx,
			multiSite.actor,
			params.orgId,
			params.roleId,
			params.assignmentId,
		),
	);
};
