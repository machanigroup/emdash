/**
 * POST /_emdash/api/auth/logout
 *
 * Destroys the current session and logs the user out.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiSuccess, handleError } from "#api/error.js";
import { isSafeRedirect } from "#api/redirect.js";
import { revokeUserSession } from "#auth/user-sessions.js";

import { resolveSessionUser } from "../../../session-user.js";

export const POST: APIRoute = async ({ session, url, locals }) => {
	try {
		if (session) {
			const db = locals?.emdash?.db;
			const current = db ? await resolveSessionUser(session) : undefined;
			if (db && current?.sid) {
				await revokeUserSession(db, current.id, current.sid).catch((error) => {
					console.error("[logout] revoking the session record failed:", error);
				});
			}
			session.destroy();
		}

		// Check for redirect parameter
		const redirect = url.searchParams.get("redirect");

		if (isSafeRedirect(redirect)) {
			return new Response(null, {
				status: 302,
				headers: { Location: redirect },
			});
		}

		return apiSuccess({
			success: true,
			message: "Logged out successfully",
		});
	} catch (error) {
		return handleError(error, "Logout failed", "LOGOUT_ERROR");
	}
};

// No GET handler — logout must be POST-only to prevent CSRF via link/img tags
