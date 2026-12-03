/**
 * Restore revision endpoint - injected by EmDash integration
 *
 * POST /_emdash/api/revisions/{revisionId}/restore - Restore revision
 *
 * Optional JSON body: { overrideLock?: boolean, publish?: boolean }
 *   publish — publish the restored version straight away. Requires the
 *   permission to publish the entry as well as to edit it.
 */

import type { APIRoute } from "astro";

import { requireOwnerPerm, requirePerm } from "#api/authorize.js";
import { apiError, mapErrorStatus, unwrapResult } from "#api/error.js";
import { claimEntryLockForWrite } from "#api/handlers/entry-lock.js";
import { isParseError, parseOptionalBody } from "#api/parse.js";
import { revisionRestoreBody } from "#api/schemas.js";
import { invalidateRouteCache } from "#cache/route-cache.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, request, locals, cache }) => {
	const { emdash, user } = locals;
	const revisionId = params.revisionId!;
	const body = await parseOptionalBody(request, revisionRestoreBody, {});
	if (isParseError(body)) return body;

	if (
		!emdash?.handleRevisionRestore ||
		!emdash?.handleRevisionGet ||
		!emdash?.handleContentGetById
	) {
		return apiError("NOT_CONFIGURED", "EmDash not configured", 500);
	}

	const roleDenied = requirePerm(user, "content:edit_own");
	if (roleDenied) return roleDenied;

	// Fetch the revision to discover which content entry it belongs to
	const revision = await emdash.handleRevisionGet(revisionId);
	if (!revision.success) {
		return apiError(
			revision.error?.code ?? "UNKNOWN_ERROR",
			revision.error?.message ?? "Revision not found",
			mapErrorStatus(revision.error?.code),
		);
	}

	const collection = revision.data?.item?.collection;
	const entryId = revision.data?.item?.entryId;

	if (!collection || !entryId) {
		return apiError("INVALID_REVISION", "Revision is missing collection or entry reference", 400);
	}

	// Fetch the content entry to check ownership
	const existing = await emdash.handleContentGetById(collection, entryId);
	if (!existing.success) {
		return apiError(
			existing.error?.code ?? "UNKNOWN_ERROR",
			existing.error?.message ?? "Content not found",
			mapErrorStatus(existing.error?.code),
		);
	}

	const authorId = existing.data?.item?.authorId ?? "";

	// Check ownership: authors can only restore their own content, editors+ can restore any
	const denied = requireOwnerPerm(user, authorId, "content:edit_own", "content:edit_any");
	if (denied) return denied;
	if (body.publish) {
		const publishDenied = requireOwnerPerm(
			user,
			authorId,
			"content:publish_own",
			"content:publish_any",
		);
		if (publishDenied) return publishDenied;
		if (!emdash.handleContentPublish) {
			return apiError("NOT_CONFIGURED", "EmDash not configured", 500);
		}
	}

	const refusal = await claimEntryLockForWrite(emdash.db, collection, entryId, user!.id, {
		override: body.overrideLock,
	});
	if (refusal) {
		return apiError(refusal.code, refusal.message, mapErrorStatus(refusal.code), {
			...refusal.details,
		});
	}

	const result = await emdash.handleRevisionRestore(revisionId, user!.id, user!.role);
	if (!body.publish || !result.success) return unwrapResult(result);

	const published = await emdash.handleContentPublish(collection, entryId, {
		actor: { id: user!.id, role: user!.role },
		origin: { source: "api" },
	});
	if (published.success) await invalidateRouteCache(cache, [collection, entryId]);
	return unwrapResult(published);
};
