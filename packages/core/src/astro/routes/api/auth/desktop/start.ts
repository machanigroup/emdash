/**
 * GET /_emdash/api/auth/desktop/start?redirect=<registered scheme>&state=<random>
 *     &code_challenge=<S256 challenge>&code_challenge_method=S256
 *
 * Starts Google sign-in in the system browser for a desktop app. The
 * redirect must be one of the site's `desktopSignIn.redirects`. The callback
 * then sends a single-use handoff code to that redirect instead of signing
 * the browser in (see `#auth/desktop-handoff.js`).
 */

import type { APIRoute } from "astro";

import { apiError } from "#api/error.js";
import { getPublicOrigin } from "#api/public-url.js";
import {
	allowedDesktopRedirects,
	DESKTOP_HANDOFF_COOKIE,
	DESKTOP_HANDOFF_COOKIE_PATH,
	DESKTOP_HANDOFF_PENDING_TTL_MS,
	DESKTOP_HANDOFF_PROVIDER,
	encodePendingHandoff,
	isAllowedDesktopRedirect,
	isDesktopState,
	isPkceChallenge,
} from "#auth/desktop-handoff.js";
import { checkRateLimit, getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";

export const prerender = false;

export const GET: APIRoute = async ({ request, locals, cookies }) => {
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

	const url = new URL(request.url);
	const redirect = url.searchParams.get("redirect");
	const state = url.searchParams.get("state");
	if (!isAllowedDesktopRedirect(emdash.config, redirect)) {
		return apiError("INVALID_REDIRECT", "This app is not registered for sign-in", 400);
	}
	if (!isDesktopState(state)) {
		return apiError("INVALID_STATE", "Missing or malformed state", 400);
	}
	const challenge = url.searchParams.get("code_challenge");
	if (url.searchParams.get("code_challenge_method") !== "S256" || !isPkceChallenge(challenge)) {
		return apiError("INVALID_CHALLENGE", "Missing or malformed S256 code_challenge", 400);
	}

	const publicOrigin = getPublicOrigin(url, emdash.config);
	cookies.set(DESKTOP_HANDOFF_COOKIE, encodePendingHandoff(redirect, state, challenge), {
		path: DESKTOP_HANDOFF_COOKIE_PATH,
		httpOnly: true,
		sameSite: "lax",
		secure: new URL(publicOrigin).protocol === "https:",
		maxAge: DESKTOP_HANDOFF_PENDING_TTL_MS / 1000,
	});

	return new Response(null, {
		status: 302,
		headers: {
			Location: `/_emdash/api/auth/oauth/${DESKTOP_HANDOFF_PROVIDER}?desktop=1`,
			"Cache-Control": "no-store",
		},
	});
};
