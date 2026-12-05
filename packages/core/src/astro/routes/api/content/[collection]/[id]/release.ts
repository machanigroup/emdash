/**
 * The content release holding an entry's pending changes
 *
 * GET /_emdash/api/content/{collection}/{id}/release - { release } or { release: null }
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleEntryRelease } from "#api/handlers/releases.js";

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:read");
	if (denied) return denied;

	return unwrapResult(await handleEntryRelease(emdash.db, params.collection!, params.id!));
};
