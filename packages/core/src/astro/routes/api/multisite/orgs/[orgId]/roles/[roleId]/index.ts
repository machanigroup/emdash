/**
 * PUT /_emdash/api/multisite/orgs/:orgId/roles/:roleId - replace a custom role's name and permissions
 * DELETE /_emdash/api/multisite/orgs/:orgId/roles/:roleId - delete it; its holders fall back to their built-in role
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleDeleteRole, handleUpdateRole } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { customRoleBody } from "#api/schemas.js";

export const PUT: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.roleId)
		return apiError("MISSING_PARAM", "Missing organization or role id", 400);
	const body = await parseBody(request, customRoleBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleUpdateRole(multiSite.ctx, multiSite.actor, params.orgId, params.roleId, body),
	);
};

export const DELETE: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.roleId)
		return apiError("MISSING_PARAM", "Missing organization or role id", 400);
	return unwrapResult(
		await handleDeleteRole(multiSite.ctx, multiSite.actor, params.orgId, params.roleId),
	);
};
