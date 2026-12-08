/**
 * GET /_emdash/api/auth/oauth/[provider]
 *
 * Start OAuth flow - redirects to provider authorization URL
 */

import type { APIRoute } from "astro";

export const prerender = false;

import {
	createAuthorizationUrl,
	isValidMicrosoftTenant,
	type OAuthConsumerConfig,
} from "@emdash-cms/auth";

import { getPublicOrigin } from "#api/public-url.js";
import {
	DESKTOP_HANDOFF_PROVIDER,
	readDesktopRequest,
	savePendingDesktop,
} from "#auth/desktop-handoff.js";
import { getOAuthEnv } from "#auth/oauth-env.js";
import {
	createOAuthStateStore,
	OAUTH_STATE_COOKIE_PATH,
	OAUTH_STATE_TTL_MS,
	oauthStateCookieName,
} from "#auth/oauth-state-store.js";
import { checkRateLimit, getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";

type ProviderName = "github" | "google" | "microsoft";

const VALID_PROVIDERS = new Set<string>(["github", "google", "microsoft"]);

/** Invite tokens are base64url; clamp shape and length before persisting to state. */
const INVITE_TOKEN_REGEX = /^[A-Za-z0-9_-]{1,256}$/;

function isValidProvider(provider: string): provider is ProviderName {
	return VALID_PROVIDERS.has(provider);
}

/** Safely extract a string value from an env-like record */
function envString(env: Record<string, unknown>, ...keys: string[]): string | undefined {
	for (const key of keys) {
		const val = env[key];
		if (typeof val === "string" && val) return val;
	}
	return undefined;
}

/**
 * Get OAuth config from environment variables
 */
function getOAuthConfig(env: Record<string, unknown>): OAuthConsumerConfig["providers"] {
	const providers: OAuthConsumerConfig["providers"] = {};

	// GitHub
	const githubClientId = envString(env, "EMDASH_OAUTH_GITHUB_CLIENT_ID", "GITHUB_CLIENT_ID");
	const githubClientSecret = envString(
		env,
		"EMDASH_OAUTH_GITHUB_CLIENT_SECRET",
		"GITHUB_CLIENT_SECRET",
	);
	if (githubClientId && githubClientSecret) {
		providers.github = {
			clientId: githubClientId,
			clientSecret: githubClientSecret,
		};
	}

	// Google
	const googleClientId = envString(env, "EMDASH_OAUTH_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID");
	const googleClientSecret = envString(
		env,
		"EMDASH_OAUTH_GOOGLE_CLIENT_SECRET",
		"GOOGLE_CLIENT_SECRET",
	);
	if (googleClientId && googleClientSecret) {
		providers.google = {
			clientId: googleClientId,
			clientSecret: googleClientSecret,
		};
	}

	// Microsoft
	const microsoftClientId = envString(
		env,
		"EMDASH_OAUTH_MICROSOFT_CLIENT_ID",
		"MICROSOFT_CLIENT_ID",
	);
	const microsoftClientSecret = envString(
		env,
		"EMDASH_OAUTH_MICROSOFT_CLIENT_SECRET",
		"MICROSOFT_CLIENT_SECRET",
	);
	const microsoftTenant = envString(env, "EMDASH_OAUTH_MICROSOFT_TENANT_ID", "MICROSOFT_TENANT_ID");
	if (
		microsoftClientId &&
		microsoftClientSecret &&
		microsoftTenant &&
		isValidMicrosoftTenant(microsoftTenant)
	) {
		providers.microsoft = {
			clientId: microsoftClientId,
			clientSecret: microsoftClientSecret,
			tenant: microsoftTenant,
		};
	}

	return providers;
}

export const GET: APIRoute = async ({ params, request, locals, cookies, redirect }) => {
	const { emdash } = locals;
	const provider = params.provider;

	// Determine where to redirect errors (setup wizard or login page)
	const referer = request.headers.get("referer") ?? "";
	const errorRedirectBase = referer.includes("/setup")
		? "/_emdash/admin/setup"
		: "/_emdash/admin/login";

	// Validate provider
	if (!provider || !isValidProvider(provider)) {
		return redirect(
			`${errorRedirectBase}?error=invalid_provider&message=${encodeURIComponent("Invalid OAuth provider")}`,
		);
	}

	if (!emdash?.db) {
		return redirect(
			`${errorRedirectBase}?error=server_error&message=${encodeURIComponent("Database not configured")}`,
		);
	}

	try {
		const url = new URL(request.url);

		const ip = getClientIp(request, getTrustedProxyHeaders(emdash.config));
		const rateLimit = await checkRateLimit(emdash.db, ip, "oauth/start", 20, 60);
		if (!rateLimit.allowed) {
			return redirect(
				`${errorRedirectBase}?error=rate_limited&message=${encodeURIComponent("Too many sign-in attempts. Try again in a minute.")}`,
			);
		}

		// Astro 6 removed `Astro.locals.runtime.env` (reading it throws).
		// Cloudflare bindings come from `virtual:emdash/env`. On Node that
		// export is undefined; production reads `process.env`, and
		// build-time `import.meta.env` is only a dev fallback.
		const env = await getOAuthEnv();
		const providers = getOAuthConfig(env);

		if (!providers[provider]) {
			const tenantHint =
				provider === "microsoft"
					? " Microsoft also needs EMDASH_OAUTH_MICROSOFT_TENANT_ID or MICROSOFT_TENANT_ID: a directory (tenant) ID, or common, organizations or consumers."
					: "";
			return redirect(
				`${errorRedirectBase}?error=provider_not_configured&message=${encodeURIComponent(`OAuth provider ${provider} is not configured. Set either EMDASH_OAUTH_${provider.toUpperCase()}_CLIENT_ID and EMDASH_OAUTH_${provider.toUpperCase()}_CLIENT_SECRET, or ${provider.toUpperCase()}_CLIENT_ID and ${provider.toUpperCase()}_CLIENT_SECRET.${tenantHint}`)}`,
			);
		}

		const publicOrigin = getPublicOrigin(url, emdash?.config);
		const config: OAuthConsumerConfig = {
			baseUrl: `${publicOrigin}/_emdash`,
			providers,
		};

		// A desktop sign-in (desktop/start) continues here with `desktop=1` and
		// the app's request, checked again. It is kept server-side with this
		// flow's OAuth state, so only this flow's callback can hand it on.
		let desktopRequest = null;
		if (url.searchParams.get("desktop") === "1") {
			const read =
				provider === DESKTOP_HANDOFF_PROVIDER
					? readDesktopRequest(emdash.config, url.searchParams)
					: null;
			if (!read?.ok) {
				return redirect(
					`${errorRedirectBase}?error=invalid_request&message=${encodeURIComponent("This desktop sign-in request is not valid. Start again from the app.")}`,
				);
			}
			desktopRequest = read.request;
		}

		const stateStore = createOAuthStateStore(emdash.db);

		// When the flow starts from an invite link, carry the invite token so the
		// callback can complete the invite for a matching, verified email. Validate
		// its shape/length first: this endpoint is unauthenticated, so we avoid
		// persisting arbitrary or oversized values into the short-lived state store.
		const rawInvite = url.searchParams.get("invite");
		const inviteToken = rawInvite && INVITE_TOKEN_REGEX.test(rawInvite) ? rawInvite : undefined;

		const { url: authUrl, state } = await createAuthorizationUrl(config, provider, stateStore, {
			inviteToken: desktopRequest ? undefined : inviteToken,
		});

		let providerUrl = authUrl;
		if (desktopRequest) {
			await savePendingDesktop(emdash.db, state, desktopRequest);
			// Always show Google's account chooser for an app sign-in, so it never
			// completes silently for someone already signed in to Google.
			const chooser = new URL(authUrl);
			chooser.searchParams.set("prompt", "select_account");
			providerUrl = chooser.toString();
		}

		// Lax, not Strict: the provider's redirect back is a cross-site navigation.
		// `secure` follows the public origin because the request URL can be
		// `http:` behind a TLS-terminating proxy.
		const cookieName = oauthStateCookieName(state);
		if (!cookieName) throw new Error("Unexpected OAuth state format");
		cookies.set(cookieName, state, {
			path: OAUTH_STATE_COOKIE_PATH,
			httpOnly: true,
			sameSite: "lax",
			secure: new URL(publicOrigin).protocol === "https:",
			maxAge: OAUTH_STATE_TTL_MS / 1000,
		});

		return redirect(providerUrl);
	} catch (error) {
		console.error("OAuth initiation error:", error);
		return redirect(
			`${errorRedirectBase}?error=oauth_error&message=${encodeURIComponent("Failed to start OAuth flow. Please try again.")}`,
		);
	}
};
