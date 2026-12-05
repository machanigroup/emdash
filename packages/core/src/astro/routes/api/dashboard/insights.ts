/**
 * Content insights for the dashboard: stale drafts, entries in review,
 * published per week, content not updated for months, scheduled this week,
 * and missing SEO descriptions and alt text
 *
 * GET /_emdash/api/dashboard/insights
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleDashboardInsights } from "#api/handlers/insights.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	const response = unwrapResult(await handleDashboardInsights(emdash.db));
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
