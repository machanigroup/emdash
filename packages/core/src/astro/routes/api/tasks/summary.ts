/**
 * Open tasks on this site by person, and how many are overdue
 *
 * GET /_emdash/api/tasks/summary
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleTaskSummary } from "#api/handlers/tasks.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	return unwrapResult(await handleTaskSummary(emdash.db));
};
