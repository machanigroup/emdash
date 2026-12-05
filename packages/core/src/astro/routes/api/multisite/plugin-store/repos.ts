/**
 * POST /_emdash/api/multisite/plugin-store/repos - allow the store to read a repository
 * DELETE /_emdash/api/multisite/plugin-store/repos?repo=owner/name - stop reading it
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleStoreAddRepo, handleStoreRemoveRepo } from "#api/handlers/plugin-store.js";
import { isParseError, parseBody } from "#api/parse.js";
import { pluginStoreRequest } from "#api/plugin-store-route.js";
import { pluginStoreRepoBody } from "#api/schemas.js";

export const POST: APIRoute = async ({ locals, request }) => {
	const store = pluginStoreRequest(locals, "admin", request);
	if (store instanceof Response) return store;
	const body = await parseBody(request, pluginStoreRepoBody);
	if (isParseError(body)) return body;
	return unwrapResult(await handleStoreAddRepo(store.deps, store.actor, body.repo));
};

export const DELETE: APIRoute = async ({ locals, request, url }) => {
	const store = pluginStoreRequest(locals, "admin", request);
	if (store instanceof Response) return store;
	const repo = url.searchParams.get("repo");
	if (!repo) return apiError("MISSING_PARAM", "Missing repository", 400);
	return unwrapResult(await handleStoreRemoveRepo(store.deps, store.actor, repo));
};
