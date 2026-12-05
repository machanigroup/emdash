/**
 * POST /_emdash/api/multisite/plugin-store/sites/:siteId/:slug - install a listed plugin on the site
 * DELETE /_emdash/api/multisite/plugin-store/sites/:siteId/:slug - remove it from the site, keeping its data
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleStoreInstall, handleStoreRemove } from "#api/handlers/plugin-store.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";

export const POST: APIRoute = async ({ params, locals, request }) => {
	const store = pluginStoreRequest(locals, "multisite:plugins", request);
	if (store instanceof Response) return store;
	if (!params.siteId || !params.slug)
		return apiError("MISSING_PARAM", "Missing site or plugin", 400);
	return unwrapResult(
		await handleStoreInstall(store.deps, store.actor, params.siteId, params.slug),
	);
};

export const DELETE: APIRoute = async ({ params, locals, request }) => {
	const store = pluginStoreRequest(locals, "multisite:plugins", request);
	if (store instanceof Response) return store;
	if (!params.siteId || !params.slug)
		return apiError("MISSING_PARAM", "Missing site or plugin", 400);
	return unwrapResult(await handleStoreRemove(store.deps, store.actor, params.siteId, params.slug));
};
