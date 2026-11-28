/**
 * GET    /_emdash/api/auth/sessions - the signed-in user's active sessions
 * DELETE /_emdash/api/auth/sessions - sign out every other session
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleListSessions, handleRevokeSessions } from "#api/handlers/user-sessions.js";
import { getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";
import { sessionPolicy } from "#auth/user-sessions.js";

import { resolveSessionUser } from "../../../../session-user.js";

export const GET: APIRoute = async ({ locals, session }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	if (!user) return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	const current = await resolveSessionUser(session);
	return unwrapResult(
		await handleListSessions(emdash.db, user.id, current?.sid, sessionPolicy(emdash.config)),
	);
};

export const DELETE: APIRoute = async ({ locals, session, request }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	if (!user) return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	const current = await resolveSessionUser(session);
	return unwrapResult(
		await handleRevokeSessions(emdash.db, {
			userId: user.id,
			sessionId: null,
			keepId: current?.sid ?? null,
			actorId: user.id,
			actorIp: getClientIp(request, getTrustedProxyHeaders(emdash.config)),
		}),
	);
};
