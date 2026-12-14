/**
 * GET /_emdash/api/auth/mode
 *
 * Public endpoint that returns the active authentication mode.
 * Used by the login page to determine which login UI to render.
 *
 * Unlike the full manifest endpoint, this is intentionally public
 * and returns only the auth mode — no collection schemas, plugin
 * info, or other internal details.
 */

import type { APIRoute } from "astro";

import { apiSuccess } from "#api/error.js";
import { getAuthMode } from "#auth/mode.js";

import { adminHostSignInDomains } from "../../../../multisite/sign-in.js";

export const prerender = false;

/** At most this many site names go to the sign-in page. */
const MAX_SIGN_IN_SITES = 50;

export const GET: APIRoute = async ({ locals }) => {
	const { emdash } = locals;

	const authMode = getAuthMode(emdash?.config);

	// Only check signup for passkey auth (external providers handle their own)
	let signupEnabled = false;
	if (emdash?.db && authMode.type === "passkey") {
		try {
			const { sql } = await import("kysely");
			const result = await sql<{ cnt: unknown }>`
				SELECT COUNT(*) as cnt FROM allowed_domains WHERE enabled = 1
			`.execute(emdash.db);
			signupEnabled = Number(result.rows[0]?.cnt ?? 0) > 0;
		} catch {
			// Table may not exist yet
		}
	}

	// Collect pluggable auth providers (from authProviders config)
	const providers = (emdash?.config?.authProviders ?? []).map((p) => ({
		id: p.id,
		label: p.label,
	}));

	// On the shared admin host with sign-in domains, people sign in only
	// through the configured providers.
	const providersOnly = adminHostSignInDomains(emdash?.config) !== null;

	// The admin host's sign-in page lists the websites edited there. The names
	// come from the site table hostname routing has already cached.
	let sites: string[] | undefined;
	if (providersOnly) {
		try {
			sites = (await locals.emdashMultiSite?.router.activeSiteNames())?.slice(0, MAX_SIGN_IN_SITES);
		} catch {
			sites = undefined;
		}
	}

	return apiSuccess({
		authMode: authMode.type === "external" ? authMode.providerType : "passkey",
		signupEnabled: signupEnabled && !providersOnly,
		providers,
		...(providersOnly ? { providersOnly: true } : {}),
		...(sites?.length ? { sites } : {}),
	});
};
