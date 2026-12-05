/**
 * POST /_emdash/api/multisite/orgs/:orgId/roles/:roleId/assignments - give the role to a member or a team, on one site or the whole organization
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleAssignRole } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { customRoleAssignBody } from "#api/schemas.js";

export const POST: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.roleId)
		return apiError("MISSING_PARAM", "Missing organization or role id", 400);
	const body = await parseBody(request, customRoleAssignBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleAssignRole(multiSite.ctx, multiSite.actor, params.orgId, params.roleId, body),
	);
};
