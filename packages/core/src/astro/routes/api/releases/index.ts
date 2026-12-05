/**
 * Content releases of this site
 *
 * GET  /_emdash/api/releases?status=active&limit=20&cursor=0 - List releases
 * POST /_emdash/api/releases - Create a release
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleReleaseCreate, handleReleaseList } from "#api/handlers/releases.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { releaseBody, releaseListQuery } from "#api/schemas.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:read");
	if (denied) return denied;
	const query = parseQuery(url, releaseListQuery);
	if (isParseError(query)) return query;

	return unwrapResult(
		await handleReleaseList(emdash.db, {
			status: query.status,
			limit: query.limit,
			offset: query.cursor ? Number(query.cursor) : 0,
		}),
	);
};

export const POST: APIRoute = async ({ locals, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;
	const body = await parseBody(request, releaseBody);
	if (isParseError(body)) return body;

	return unwrapResult(
		await handleReleaseCreate(emdash.db, { id: user!.id, role: user!.role }, body),
		201,
	);
};
