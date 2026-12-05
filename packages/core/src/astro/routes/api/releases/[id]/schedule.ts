/**
 * Schedule or unschedule a content release
 *
 * POST   /_emdash/api/releases/{id}/schedule - { scheduledAt }
 * DELETE /_emdash/api/releases/{id}/schedule - Back to open
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReleaseSchedule, handleReleaseUnschedule } from "#api/handlers/releases.js";
import { isParseError, parseBody } from "#api/parse.js";
import { releaseScheduleBody } from "#api/schemas.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, locals, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.releaseSite) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;
	const body = await parseBody(request, releaseScheduleBody);
	if (isParseError(body)) return body;

	return unwrapResult(
		await handleReleaseSchedule(
			emdash.releaseSite,
			{ id: user!.id, role: user!.role },
			params.id!,
			body.scheduledAt,
		),
	);
};

export const DELETE: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;

	return unwrapResult(await handleReleaseUnschedule(emdash.db, params.id!));
};
