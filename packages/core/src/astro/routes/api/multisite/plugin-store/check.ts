/**
 * POST /_emdash/api/multisite/plugin-store/check - check GitHub for new releases now
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { handleStoreCheck } from "#api/handlers/plugin-store.js";
import { isParseError, parseBody } from "#api/parse.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";
import { pluginStoreCheckBody } from "#api/schemas.js";

export const POST: APIRoute = async ({ locals, request }) => {
	const store = pluginStoreRequest(locals, "multisite:plugins", request);
	if (store instanceof Response) return store;
	const body = await parseBody(request, pluginStoreCheckBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleStoreCheck(store.deps, store.actor, body.siteId ?? null));
};
