/**
 * GET /_emdash/api/multisite/plugin-store/sites/:siteId - the approved plugins and whether the site runs each
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleSiteStore } from "#api/handlers/plugin-store.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";

export const GET: APIRoute = async ({ params, locals, request }) => {
	const store = pluginStoreRequest(locals, "multisite:read", request);
	if (store instanceof Response) return store;
	if (!params.siteId) return apiError("MISSING_PARAM", "Missing site", 400);
	const response = unwrapResult(await handleSiteStore(store.deps, store.actor, params.siteId));
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
