/**
 * Duplicate content endpoint - injected by EmDash integration
 *
 * POST /_emdash/api/content/{collection}/{id}/duplicate - Create a copy
 */

import { hasPermission } from "@emdash-cms/auth";
import type { APIRoute } from "astro";

import { requirePerm, requireOwnerPerm } from "#api/authorize.js";
import { apiError, mapErrorStatus, unwrapResult } from "#api/error.js";
import { isParseError, parseOptionalBody } from "#api/parse.js";
import { contentDuplicateBody } from "#api/schemas.js";

export const prerender = false;

export const POST: APIRoute = async ({ params, request, locals }) => {
	const { emdash, user } = locals;
	const collection = params.collection!;
	const id = params.id!;

	if (!emdash?.handleContentDuplicate || !emdash?.handleContentGetForWrite) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}
	const denied = requirePerm(user, "content:create");
	if (denied) return denied;

	const body = await parseOptionalBody(request, contentDuplicateBody, {});
	if (isParseError(body)) return body;

	// Fetch item to check ownership — duplicating requires read access to the source
	const existing = await emdash.handleContentGetForWrite(collection, id);
	if (!existing.success) {
		return apiError(
			existing.error?.code ?? "UNKNOWN_ERROR",
			existing.error?.message ?? "Unknown error",
			mapErrorStatus(existing.error?.code),
		);
	}

	const existingItem = existing.data.item;
	const authorId = existingItem.authorId ?? "";
	// Duplicating requires read access to the source — check ownership-based edit permissions
	// since content:read is flat (no own/any split). This ensures authors can only duplicate their own.
	const readDenied = requireOwnerPerm(user, authorId, "content:edit_own", "content:edit_any");
	if (readDenied) return readDenied;

	const resolvedId = existingItem.id;

	// Each translation copied is a source the user must be able to duplicate on its own.
	if (body.allTranslations && !hasPermission(user, "content:edit_any")) {
		if (!emdash.handleContentTranslations) {
			return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
		}
		const translations = await emdash.handleContentTranslations(collection, resolvedId);
		if (!translations.success) return unwrapResult(translations);
		const items = await Promise.all(
			translations.data.translations.map((translation) =>
				emdash.handleContentGet(collection, translation.id),
			),
		);
		for (const translation of items) {
			if (!translation.success) continue;
			const translationDenied = requireOwnerPerm(
				user,
				translation.data.item.authorId ?? "",
				"content:edit_own",
				"content:edit_any",
			);
			if (translationDenied) return translationDenied;
		}
	}

	const result = await emdash.handleContentDuplicate(collection, resolvedId, user?.id, {
		allTranslations: body.allTranslations,
		actor: user ? { id: user.id, role: user.role } : undefined,
	});

	return unwrapResult(result, 201);
};
