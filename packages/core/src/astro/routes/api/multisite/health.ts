/**
 * GET /_emdash/api/multisite/health
 *
 * The health of every site in the deployment: database reachability, the
 * last publish and webhook delivery, the last backup, media, and scheduled
 * publishing. Deployment Admins only.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleSiteHealth, openSiteStorage } from "#api/handlers/multisite-ops.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const GET: APIRoute = async ({ locals, request }) => {
	const scoped = multiSiteRequest(locals, "multisite:read", request);
	if (scoped instanceof Response) return scoped;
	const router = locals.emdashMultiSite?.router;
	if (!router) return apiError("NOT_FOUND", "Not found", 404);
	const response = unwrapResult(
		await handleSiteHealth(scoped.ctx, scoped.actor, {
			siteStorage: async (siteId) => {
				const site = await router.siteById(siteId);
				return site ? openSiteStorage(site.config, createStorage) : null;
			},
		}),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};
