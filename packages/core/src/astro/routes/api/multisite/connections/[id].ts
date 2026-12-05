/**
 * DELETE /_emdash/api/multisite/connections/:id
 *
 * Revokes one of the signed-in person's connected applications.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleRevokeOAuthConnection } from "#api/handlers/oauth-connections.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const DELETE: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "admin", request);
	if (multiSite instanceof Response) return multiSite;
	const denied = requirePerm(locals.user, "auth:manage_own_credentials");
	if (denied) return denied;
	if (!params.id) return apiError("MISSING_PARAM", "Missing connection id", 400);
	return unwrapResult(await handleRevokeOAuthConnection(multiSite.ctx, multiSite.actor, params.id));
};
