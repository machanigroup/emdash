/**
 * PUT /_emdash/api/multisite/plugin-store/token - save the GitHub token, encrypted
 * DELETE /_emdash/api/multisite/plugin-store/token - remove it
 *
 * Neither returns the token: only whether one is set, when, and by whom.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { handleStoreRemoveToken, handleStoreSetToken } from "#api/handlers/plugin-store.js";
import { isParseError, parseBody } from "#api/parse.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";
import { pluginStoreTokenBody } from "#api/schemas.js";

export const PUT: APIRoute = async ({ locals, request }) => {
	const store = pluginStoreRequest(locals, "admin", request);
	if (store instanceof Response) return store;
	const body = await parseBody(request, pluginStoreTokenBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleStoreSetToken(store.deps, store.actor, body.token));
};

export const DELETE: APIRoute = async ({ locals, request }) => {
	const store = pluginStoreRequest(locals, "admin", request);
	if (store instanceof Response) return store;
	return unwrapResult(await handleStoreRemoveToken(store.deps, store.actor));
};
