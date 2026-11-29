/**
 * GET    /_emdash/api/admin/users/:id/sessions - a user's active sessions
 * DELETE /_emdash/api/admin/users/:id/sessions - sign the user out everywhere
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleListSessions, handleRevokeSessions } from "#api/handlers/user-sessions.js";
import { getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";
import { sessionPolicy } from "#auth/user-sessions.js";

export const GET: APIRoute = async ({ params, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "users:manage");
	if (denied) return denied;
	if (!params.id) return apiError("MISSING_PARAM", "Missing user id", 400);
	return unwrapResult(
		await handleListSessions(emdash.db, params.id, undefined, sessionPolicy(emdash.config)),
	);
};

export const DELETE: APIRoute = async ({ params, locals, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "users:manage");
	if (denied) return denied;
	if (!user || !params.id) return apiError("MISSING_PARAM", "Missing user id", 400);
	return unwrapResult(
		await handleRevokeSessions(emdash.db, {
			userId: params.id,
			sessionId: null,
			actorId: user.id,
			actorIp: getClientIp(request, getTrustedProxyHeaders(emdash.config)),
		}),
	);
};
