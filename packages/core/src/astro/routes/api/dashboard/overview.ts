/**
 * Dashboard operations overview
 *
 * GET /_emdash/api/dashboard/overview?since= - Recently published and drafts in progress,
 * new form submissions since `since`, the site's health, and recent team activity. Each
 * section is present only for callers allowed to see it.
 */

import { hasPermission } from "@emdash-cms/auth";
import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, handleError, unwrapResult } from "#api/error.js";
import { handleDashboardOverview } from "#api/handlers/dashboard-overview.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { dashboardOverviewQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;

	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	const query = parseQuery(url, dashboardOverviewQuery);
	if (isParseError(query)) return query;

	try {
		const response = unwrapResult(
			await handleDashboardOverview(emdash.db, {
				userId: user!.id,
				publishing: true,
				leads: hasPermission(user, "plugins:read"),
				health: hasPermission(user, "settings:manage"),
				activity: hasPermission(user, "content:edit_any"),
				since: query.since,
				storage: emdash.storage ?? null,
			}),
		);
		response.headers.set("Cache-Control", "private, no-store");
		return response;
	} catch (error) {
		return handleError(error, "Failed to load the dashboard overview", "DASHBOARD_ERROR");
	}
};
