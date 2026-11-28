/**
 * GET /_emdash/api/auth/invite/accept
 *
 * Validate an invite token and return invite data for the UI.
 * This is called when the invitee clicks the email link.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { validateInvite, InviteError, roleFromLevel } from "@emdash-cms/auth";
import { createKyselyAdapter } from "@emdash-cms/auth/adapters/kysely";

import { apiError, apiSuccess, handleError } from "#api/error.js";
import {
	checkRateLimit,
	getClientIp,
	rateLimitResponse,
	recordSignInFailure,
} from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";

export const GET: APIRoute = async ({ url, locals, request }) => {
	const { emdash } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	const token = url.searchParams.get("token");

	if (!token) {
		return apiError("MISSING_PARAM", "Token is required", 400);
	}

	const ip = getClientIp(request, getTrustedProxyHeaders(emdash.config));
	const rateLimit = await checkRateLimit(emdash.db, ip, "invite/accept", 10, 60);
	if (!rateLimit.allowed) return rateLimitResponse(60);

	try {
		const adapter = createKyselyAdapter(emdash.db);
		const invite = await validateInvite(adapter, token);

		return apiSuccess({
			success: true,
			email: invite.email,
			role: invite.role,
			roleName: roleFromLevel(invite.role),
		});
	} catch (error) {
		if (error instanceof InviteError) {
			if (error.code === "invalid_token" || error.code === "token_expired") {
				await recordSignInFailure(emdash.db, { ip, endpoint: "invite/accept" }).catch(
					(recordError) => console.error("[invite] counting the failure failed:", recordError),
				);
			}
			const statusMap: Record<string, number> = {
				invalid_token: 404,
				token_expired: 410,
				user_exists: 409,
			};
			return apiError(error.code.toUpperCase(), error.message, statusMap[error.code] ?? 400);
		}

		return handleError(error, "Failed to validate invite", "INVITE_VALIDATE_ERROR");
	}
};
