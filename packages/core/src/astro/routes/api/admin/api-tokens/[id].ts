/**
 * Single API token endpoint
 *
 * DELETE /_emdash/api/admin/api-tokens/:id — Revoke a token
 */

import { Role } from "@emdash-cms/auth";
import type { APIRoute } from "astro";

import { apiError, handleError, unwrapResult } from "#api/error.js";
import { findOwnApiToken, handleApiTokenRevoke } from "#api/handlers/api-tokens.js";
import { auditDeploymentToken } from "#auth/deployment-token-guard.js";
import { holdsDeploymentScope } from "#auth/deployment-tokens.js";

export const prerender = false;

/**
 * Revoke (delete) an API token.
 */
export const DELETE: APIRoute = async ({ params, locals, request }) => {
	const { emdash, user } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	if (!user || user.role < Role.ADMIN) {
		return apiError("FORBIDDEN", "Admin privileges required", 403);
	}

	const tokenId = params.id;
	if (!tokenId) {
		return apiError("VALIDATION_ERROR", "Token ID is required", 400);
	}

	try {
		const token = await findOwnApiToken(emdash.db, tokenId, user.id);
		const result = await handleApiTokenRevoke(emdash.db, tokenId, user.id);
		if (result.success && token && holdsDeploymentScope(token.scopes)) {
			await auditDeploymentToken(emdash.db, {
				action: "api_token_revoke",
				actorId: user.id,
				request,
				config: emdash.config,
				token,
			});
		}
		return unwrapResult(result);
	} catch (error) {
		return handleError(error, "Failed to revoke API token", "TOKEN_REVOKE_ERROR");
	}
};
