/**
 * People a task on this site can be assigned to, matched by name
 *
 * GET /_emdash/api/tasks/assignees?q=
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleTaskAssignees } from "#api/handlers/tasks.js";

import { getRequestContext } from "../../../../request-context.js";

export const prerender = false;

const MAX_QUERY_LENGTH = 100;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;
	const query = (url.searchParams.get("q") ?? "").slice(0, MAX_QUERY_LENGTH);

	return unwrapResult(
		await handleTaskAssignees(emdash.db, query, { site: getRequestContext()?.siteServices }),
	);
};
