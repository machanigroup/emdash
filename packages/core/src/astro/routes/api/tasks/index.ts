/**
 * Tasks on this site
 *
 * GET  /_emdash/api/tasks - One page of tasks, filtered by status, assignee, entry or overdue
 * POST /_emdash/api/tasks - Create a task, optionally about an entry
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleTaskCreate, handleTaskList } from "#api/handlers/tasks.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { taskCreateBody, taskListQuery } from "#api/schemas.js";

import { getRequestContext } from "../../../../request-context.js";
import { queueTaskNotifications } from "../../../../tasks/notifications.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;
	const query = parseQuery(url, taskListQuery);
	if (isParseError(query)) return query;

	return unwrapResult(await handleTaskList(emdash.db, user!, query));
};

export const POST: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts") ?? requirePerm(user, "tasks:create");
	if (denied) return denied;
	const body = await parseBody(request, taskCreateBody);
	if (isParseError(body)) return body;

	const { result, events } = await handleTaskCreate(emdash.db, user!, body, {
		site: getRequestContext()?.siteServices,
	});
	queueTaskNotifications(
		{ db: emdash.db, email: emdash.email, request, config: emdash.config },
		events,
	);
	return unwrapResult(result, 201);
};
