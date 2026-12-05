/**
 * GET /_emdash/api/multisite/orgs/:orgId/roles - the organization's custom roles and who holds them
 * POST /_emdash/api/multisite/orgs/:orgId/roles - create a custom role
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleCreateRole, handleListRoles } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { customRoleBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	return unwrapResult(await handleListRoles(multiSite.ctx, multiSite.actor, params.orgId));
};

export const POST: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, customRoleBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleCreateRole(multiSite.ctx, multiSite.actor, params.orgId, body),
		201,
	);
};
