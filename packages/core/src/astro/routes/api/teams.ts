/**
 * GET /_emdash/api/teams
 *
 * The teams of the organization the current site belongs to, with their
 * members, for features that pick a team, such as review approvals and
 * @mentions. Empty outside a multi-site deployment.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { requirePerm } from "#api/authorize.js";
import { apiError, apiSuccess, unwrapResult } from "#api/error.js";
import { handleListSiteTeams } from "#api/handlers/multisite.js";

import { getRequestContext } from "../../../request-context.js";
import { existingSiteRouter } from "../../middleware/site.js";

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	if (!emdash) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;
	const orgId = getRequestContext()?.siteOrgId;
	const router = existingSiteRouter();
	if (!orgId || !router) return apiSuccess({ items: [] });
	return unwrapResult(
		await handleListSiteTeams(router.controlPlane, router.controlAccounts, orgId),
	);
};
