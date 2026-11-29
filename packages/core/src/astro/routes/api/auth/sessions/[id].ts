/**
 * DELETE /_emdash/api/auth/sessions/:id - sign out one of the signed-in user's sessions
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleRevokeSessions } from "#api/handlers/user-sessions.js";
import { getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";

import { resolveSessionUser } from "../../../../session-user.js";

export const DELETE: APIRoute = async ({ params, locals, session, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	if (!user) return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	if (!params.id) return apiError("MISSING_PARAM", "Missing session id", 400);
	const result = await handleRevokeSessions(emdash.db, {
		userId: user.id,
		sessionId: params.id,
		actorId: user.id,
		actorIp: getClientIp(request, getTrustedProxyHeaders(emdash.config)),
	});
	const current = await resolveSessionUser(session);
	if (result.success && current?.sid === params.id) session?.destroy();
	return unwrapResult(result);
};
