/**
 * PATCH /_emdash/api/multisite/orgs/:orgId/teams/:teamId - rename a team or change its slug
 * DELETE /_emdash/api/multisite/orgs/:orgId/teams/:teamId - delete a team; its members stay in the organization
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleDeleteTeam, handleUpdateTeam } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { teamUpdateBody } from "#api/schemas.js";

export const PATCH: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:teams", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.teamId)
		return apiError("MISSING_PARAM", "Missing organization or team id", 400);
	const body = await parseBody(request, teamUpdateBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleUpdateTeam(multiSite.ctx, multiSite.actor, params.orgId, params.teamId, body),
	);
};

export const DELETE: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:teams", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.teamId)
		return apiError("MISSING_PARAM", "Missing organization or team id", 400);
	return unwrapResult(
		await handleDeleteTeam(multiSite.ctx, multiSite.actor, params.orgId, params.teamId),
	);
};
