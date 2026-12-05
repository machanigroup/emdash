/**
 * DELETE /_emdash/api/multisite/tokens/:id - revoke one of the signed-in Deployment Admin's tokens
 *
 * The token stops working on its next request.
 */

import type { APIRoute } from "astro";

import { apiError, unwrapResult } from "#api/error.js";
import { handleApiTokenRevoke } from "#api/handlers/api-tokens.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const prerender = false;

export const DELETE: APIRoute = async ({ params, locals }) => {
	if (locals.tokenScopes) {
		return apiError("FORBIDDEN", "API tokens can't be managed with an API token", 403);
	}
	const multiSite = multiSiteRequest(locals, "admin");
	if (multiSite instanceof Response) return multiSite;
	if (!locals.emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	if (!params.id) return apiError("VALIDATION_ERROR", "Token id required", 400);
	return unwrapResult(await handleApiTokenRevoke(locals.emdash.db, params.id, multiSite.actor.id));
};
