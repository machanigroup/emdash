/**
 * GET /_emdash/api/auth/desktop/start?redirect=<registered scheme>&state=<random>
 *     &code_challenge=<S256 challenge>&code_challenge_method=S256
 *
 * Starts Google sign-in in the system browser for a desktop app. The redirect
 * must be one of the site's `desktopSignIn.redirects`. The OAuth start keeps
 * the request server-side with its own OAuth state, and the callback asks the
 * person to confirm before a handoff code goes to the app (see
 * `#auth/desktop-handoff.js`).
 */

import type { APIRoute } from "astro";

import { apiError } from "#api/error.js";
import {
	allowedDesktopRedirects,
	DESKTOP_HANDOFF_PROVIDER,
	desktopRequestParams,
	readDesktopRequest,
} from "#auth/desktop-handoff.js";
import { checkRateLimit, getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";

export const prerender = false;

const MESSAGES = {
	INVALID_REDIRECT: "This app is not registered for sign-in",
	INVALID_STATE: "Missing or malformed state",
	INVALID_CHALLENGE: "Missing or malformed S256 code_challenge",
} as const;

export const GET: APIRoute = async ({ request, locals }) => {
	const { emdash } = locals;
	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}
	if (allowedDesktopRedirects(emdash.config).length === 0) {
		return apiError("NOT_FOUND", "Desktop sign-in is not enabled", 404);
	}

	const ip = getClientIp(request, getTrustedProxyHeaders(emdash.config));
	const rateLimit = await checkRateLimit(emdash.db, ip, "desktop/start", 10, 60);
	if (!rateLimit.allowed) {
		return apiError("RATE_LIMITED", "Too many sign-in attempts. Try again in a minute.", 429);
	}

	const read = readDesktopRequest(emdash.config, new URL(request.url).searchParams);
	if (!read.ok) {
		return apiError(read.error, MESSAGES[read.error], 400);
	}

	return new Response(null, {
		status: 302,
		headers: {
			Location: `/_emdash/api/auth/oauth/${DESKTOP_HANDOFF_PROVIDER}?${desktopRequestParams(read.request).toString()}`,
			"Cache-Control": "no-store",
		},
	});
};
