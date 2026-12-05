/**
 * API token management endpoints
 *
 * GET  /_emdash/api/admin/api-tokens — List tokens for current user
 * POST /_emdash/api/admin/api-tokens — Create a new token
 */

import { Role } from "@emdash-cms/auth";
import type { APIRoute } from "astro";
import { z } from "zod";

import { apiError, handleError, unwrapResult } from "#api/error.js";
import { handleApiTokenCreate, handleApiTokenList } from "#api/handlers/api-tokens.js";
import { isParseError, parseBody } from "#api/parse.js";
import { isValidScope } from "#auth/api-tokens.js";
import { deploymentTokenExpiryError, holdsDeploymentScope } from "#auth/deployment-tokens.js";

import { getRequestContext } from "../../../../../request-context.js";

export const prerender = false;

const createTokenSchema = z.object({
	name: z.string().min(1).max(100),
	scopes: z.array(z.string().refine(isValidScope)).min(1),
	expiresAt: z.iso
		.datetime()
		.or(z.iso.datetime({ precision: -1 }))
		.optional(),
});

/**
 * List API tokens for the current user.
 * Admins can list all tokens (future: add ?userId= filter).
 */
export const GET: APIRoute = async ({ locals }) => {
	const { emdash, user } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	if (!user || user.role < Role.ADMIN) {
		return apiError("FORBIDDEN", "Admin privileges required", 403);
	}

	const result = await handleApiTokenList(emdash.db, user.id);
	return unwrapResult(result);
};

/**
 * Create a new API token.
 * Returns the raw token once — it cannot be retrieved again.
 */
export const POST: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	if (!user || user.role < Role.ADMIN) {
		return apiError("FORBIDDEN", "Admin privileges required", 403);
	}

	try {
		const body = await parseBody(request, createTokenSchema);
		if (isParseError(body)) return body;

		if (holdsDeploymentScope(body.scopes)) {
			// On a multi-site deployment these tokens live with the control plane,
			// where the multi-site routes look them up.
			if (getRequestContext()?.siteId) {
				return apiError(
					"FORBIDDEN",
					"Create tokens with multi-site or audit scopes from the admin host's IT dashboard tokens",
					403,
				);
			}
			if (locals.tokenScopes) {
				return apiError("FORBIDDEN", "API tokens can't create tokens with these scopes", 403);
			}
			const expiryError = deploymentTokenExpiryError(body.scopes, body.expiresAt);
			if (expiryError) return apiError("VALIDATION_ERROR", expiryError, 400);
		}

		const result = await handleApiTokenCreate(emdash.db, user.id, body);
		return unwrapResult(result, 201);
	} catch (error) {
		return handleError(error, "Failed to create API token", "TOKEN_CREATE_ERROR");
	}
};
