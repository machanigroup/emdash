/**
 * Entries of a content release
 *
 * POST   /_emdash/api/releases/{id}/entries - Add an entry: { collection, entryId }
 * DELETE /_emdash/api/releases/{id}/entries?collection=posts&entryId=... - Remove one
 *
 * Adding or removing an entry needs permission to edit that entry.
 */

import type { APIRoute } from "astro";

import { requireOwnerPerm, requirePerm } from "#api/authorize.js";
import { apiError, mapErrorStatus, unwrapResult } from "#api/error.js";
import { handleReleaseAddEntry, handleReleaseRemoveEntry } from "#api/handlers/releases.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { releaseEntryBody } from "#api/schemas.js";

export const prerender = false;

async function deniedForEntry(
	locals: App.Locals,
	collection: string,
	entryId: string,
): Promise<Response | null> {
	const { emdash, user } = locals;
	const denied = requirePerm(user, "releases:read");
	if (denied) return denied;
	if (!emdash?.handleContentGetForWrite) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}
	const existing = await emdash.handleContentGetForWrite(collection, entryId);
	if (!existing.success) {
		return apiError(
			existing.error?.code ?? "UNKNOWN_ERROR",
			existing.error?.message ?? "Unknown error",
			mapErrorStatus(existing.error?.code),
		);
	}
	return requireOwnerPerm(
		user,
		existing.data.item.authorId ?? "",
		"content:edit_own",
		"content:edit_any",
	);
}

export const POST: APIRoute = async ({ params, locals, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.releaseSite) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const body = await parseBody(request, releaseEntryBody);
	if (isParseError(body)) return body;
	const denied = await deniedForEntry(locals, body.collection, body.entryId);
	if (denied) return denied;

	return unwrapResult(
		await handleReleaseAddEntry(
			emdash.releaseSite,
			{ id: user!.id, role: user!.role },
			params.id!,
			body,
		),
	);
};

export const DELETE: APIRoute = async ({ params, locals, url }) => {
	const { emdash } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const query = parseQuery(url, releaseEntryBody);
	if (isParseError(query)) return query;
	const denied = await deniedForEntry(locals, query.collection, query.entryId);
	if (denied) return denied;

	return unwrapResult(await handleReleaseRemoveEntry(emdash.db, params.id!, query));
};
