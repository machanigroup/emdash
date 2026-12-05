/**
 * PATCH /_emdash/api/multisite/plugin-store/listings/:slug - approve a plugin for the store, or withdraw it
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleStoreSetApproval } from "#api/handlers/plugin-store.js";
import { isParseError, parseBody } from "#api/parse.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";
import { pluginStoreApprovalBody } from "#api/schemas.js";

export const PATCH: APIRoute = async ({ params, locals, request }) => {
	const store = pluginStoreRequest(locals, "admin", request);
	if (store instanceof Response) return store;
	if (!params.slug) return apiError("MISSING_PARAM", "Missing plugin", 400);
	const body = await parseBody(request, pluginStoreApprovalBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleStoreSetApproval(store.deps, store.actor, params.slug, body.approved),
	);
};
