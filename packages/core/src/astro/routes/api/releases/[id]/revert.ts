/**
 * Revert a published content release
 *
 * POST /_emdash/api/releases/{id}/revert
 *
 * Puts each entry back to the version that was live before the release, and
 * unpublishes entries the release published for the first time.
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { revertRelease } from "#api/handlers/releases.js";
import { invalidateRouteCache } from "#cache/route-cache.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, locals, cache }) => {
	const { emdash, user } = locals;
	if (!emdash?.releaseSite) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;

	const result = await revertRelease(emdash.releaseSite, params.id!, {
		id: user!.id,
		role: user!.role,
	});
	if (result.success) {
		await invalidateRouteCache(cache, [
			...new Set(result.data.published.flatMap(({ collection, id }) => [collection, id])),
		]);
	}
	return unwrapResult(result);
};
