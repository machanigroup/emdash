/**
 * GET /_emdash/api/multisite/connections
 *
 * The OAuth applications, such as AI clients, the signed-in person has
 * connected to their sites.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { requirePerm } from "#api/authorize.js";
import { unwrapResult } from "#api/error.js";
import { handleListOAuthConnections } from "#api/handlers/oauth-connections.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const GET: APIRoute = async ({ locals, request }) => {
	const multiSite = multiSiteRequest(locals, "admin", request);
	if (multiSite instanceof Response) return multiSite;
	const denied = requirePerm(locals.user, "auth:manage_own_credentials");
	if (denied) return denied;
	return unwrapResult(await handleListOAuthConnections(multiSite.ctx, multiSite.actor));
};
