/**
 * Publish every entry of a content release now
 *
 * POST /_emdash/api/releases/{id}/publish
 *
 * Every entry is checked first; when one can't publish, none is published
 * and the response (422 RELEASE_INVALID) lists the problems.
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { publishRelease } from "#api/handlers/releases.js";
import { invalidateRouteCache } from "#cache/route-cache.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, locals, cache }) => {
	const { emdash, user } = locals;
	if (!emdash?.releaseSite) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:manage");
	if (denied) return denied;

	const result = await publishRelease(emdash.releaseSite, params.id!, {
		actor: { id: user!.id, role: user!.role },
		source: "api",
	});
	if (result.success) {
		await invalidateRouteCache(cache, [
			...new Set(result.data.published.flatMap(({ collection, id }) => [collection, id])),
		]);
	}
	return unwrapResult(result);
};
