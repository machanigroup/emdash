/**
 * One task
 *
 * GET    /_emdash/api/tasks/{id}
 * PATCH  /_emdash/api/tasks/{id} - Its creator, its assignee, or anyone with tasks:manage
 * DELETE /_emdash/api/tasks/{id} - Its creator, or anyone with tasks:manage
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleTaskDelete, handleTaskGet, handleTaskUpdate } from "#api/handlers/tasks.js";
import { isParseError, parseBody } from "#api/parse.js";
import { taskUpdateBody } from "#api/schemas.js";

import { getRequestContext } from "../../../../request-context.js";
import { queueTaskNotifications } from "../../../../tasks/notifications.js";

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	return unwrapResult(await handleTaskGet(emdash.db, user!, params.id!));
};

export const PATCH: APIRoute = async ({ params, request, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;
	const body = await parseBody(request, taskUpdateBody);
	if (isParseError(body)) return body;

	const { result, events } = await handleTaskUpdate(emdash.db, user!, params.id!, body, {
		site: getRequestContext()?.siteServices,
	});
	queueTaskNotifications(
		{ db: emdash.db, email: emdash.email, request, config: emdash.config },
		events,
	);
	return unwrapResult(result);
};

export const DELETE: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "content:read_drafts");
	if (denied) return denied;

	return unwrapResult(await handleTaskDelete(emdash.db, user!, params.id!));
};
