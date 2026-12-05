/**
 * GET /_emdash/api/multisite/plugin-store - the store for the deployment admin: token status,
 * repositories, every listing with its approval, and which sites run each plugin
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { handleStoreOverview } from "#api/handlers/plugin-store.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";

export const GET: APIRoute = async ({ locals, request }) => {
	const store = pluginStoreRequest(locals, "multisite:read", request);
	if (store instanceof Response) return store;
	const response = unwrapResult(await handleStoreOverview(store.deps, store.actor));
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
