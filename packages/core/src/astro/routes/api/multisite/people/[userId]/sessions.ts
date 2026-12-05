/**
 * DELETE /_emdash/api/multisite/people/:userId/sessions - sign a person out everywhere
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleEndPersonSessions } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const DELETE: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.userId) return apiError("MISSING_PARAM", "Missing user id", 400);
	return unwrapResult(await handleEndPersonSessions(multiSite.ctx, multiSite.actor, params.userId));
};
