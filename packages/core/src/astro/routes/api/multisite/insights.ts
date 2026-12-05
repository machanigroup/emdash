/**
 * GET /_emdash/api/multisite/insights
 *
 * Content insight counts per site, to compare companies: every site for
 * Deployment Admins, otherwise the sites where the person is an Editor or above.
 */

import type { APIRoute } from "astro";

import { unwrapResult } from "#api/error.js";
import { handleInsightsAcrossSites } from "#api/handlers/insights.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, request }) => {
	const scoped = multiSiteRequest(locals, "admin", request);
	if (scoped instanceof Response) return scoped;

	const response = unwrapResult(await handleInsightsAcrossSites(scoped.ctx, scoped.actor));
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
