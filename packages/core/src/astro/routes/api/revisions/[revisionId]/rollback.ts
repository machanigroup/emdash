/**
 * Roll back to a revision endpoint - injected by EmDash integration
 *
 * GET  /_emdash/api/revisions/{revisionId}/rollback - The version, its author, and what's live now
 * POST /_emdash/api/revisions/{revisionId}/rollback - Restore the version and publish it
 *
 * Optional JSON body for POST: { publish?: boolean, overrideLock?: boolean }
 *   publish — defaults to true; false restores the version as the draft.
 * Needs content:rollback (Admins) and the permission to edit and publish the entry.
 */

import type { APIRoute } from "astro";

import { apiError, unwrapResult } from "#api/error.js";
import {
	handleRevisionRollback,
	handleRevisionRollbackPreview,
} from "#api/handlers/revision-rollback.js";
import { isParseError, parseOptionalBody } from "#api/parse.js";
import { revisionRollbackBody } from "#api/schemas.js";
import { invalidateRouteCache } from "#cache/route-cache.js";

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	if (!user) return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	const response = unwrapResult(
		await handleRevisionRollbackPreview(emdash, user, params.revisionId!),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};

export const POST: APIRoute = async ({ params, request, locals, cache }) => {
	const { emdash, user } = locals;
	if (!emdash) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	if (!user) return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	const body = await parseOptionalBody(request, revisionRollbackBody, {});
	if (isParseError(body)) return body;

	const result = await handleRevisionRollback(emdash, user, params.revisionId!, {
		publish: body.publish ?? true,
		overrideLock: body.overrideLock,
	});
	if (result.success && result.data.published) {
		await invalidateRouteCache(cache, [result.data.collection, result.data.entryId]);
	}
	return unwrapResult(result);
};
