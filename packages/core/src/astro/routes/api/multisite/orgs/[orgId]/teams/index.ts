/**
 * GET /_emdash/api/multisite/orgs/:orgId/teams - the organization's teams and their members
 * POST /_emdash/api/multisite/orgs/:orgId/teams - create a team
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleCreateTeam, handleListTeams } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { teamCreateBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	return unwrapResult(await handleListTeams(multiSite.ctx, multiSite.actor, params.orgId));
};

export const POST: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:teams", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, teamCreateBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleCreateTeam(multiSite.ctx, multiSite.actor, params.orgId, body),
		201,
	);
};
