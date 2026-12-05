/**
 * One content release
 *
 * GET    /_emdash/api/releases/{id} - The release, its entries and what each would change
 * PUT    /_emdash/api/releases/{id} - Edit its name, description and timing
 * DELETE /_emdash/api/releases/{id} - Delete it (not once published)
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import {
	handleReleaseDelete,
	handleReleaseGet,
	handleReleaseUpdate,
} from "#api/handlers/releases.js";
import { isParseError, parseBody } from "#api/parse.js";
import { releaseBody } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.releaseSite) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:read");
	if (denied) return denied;

	return unwrapResult(await handleReleaseGet(emdash.releaseSite, params.id!));
};

export const PUT: APIRoute = async ({ params, locals, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;
	const body = await parseBody(request, releaseBody);
	if (isParseError(body)) return body;

	return unwrapResult(await handleReleaseUpdate(emdash.db, params.id!, body));
};

export const DELETE: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;

	return unwrapResult(await handleReleaseDelete(emdash.db, params.id!));
};
