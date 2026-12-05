/**
 * PUT /_emdash/api/multisite/orgs/:orgId/teams/:teamId/members/:userId - add a member of the organization to the team
 * DELETE /_emdash/api/multisite/orgs/:orgId/teams/:teamId/members/:userId - take them out of the team
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleAddTeamMember, handleRemoveTeamMember } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const PUT: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:teams", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.teamId || !params.userId)
		return apiError("MISSING_PARAM", "Missing organization, team or user id", 400);
	return unwrapResult(
		await handleAddTeamMember(
			multiSite.ctx,
			multiSite.actor,
			params.orgId,
			params.teamId,
			params.userId,
		),
	);
};

export const DELETE: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:teams", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.teamId || !params.userId)
		return apiError("MISSING_PARAM", "Missing organization, team or user id", 400);
	return unwrapResult(
		await handleRemoveTeamMember(
			multiSite.ctx,
			multiSite.actor,
			params.orgId,
			params.teamId,
			params.userId,
		),
	);
};
