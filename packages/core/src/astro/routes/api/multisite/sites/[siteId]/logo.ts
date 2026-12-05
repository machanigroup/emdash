/**
 * PUT /_emdash/api/multisite/sites/:siteId/logo - set the logo to an image in the site's media library, or remove it
 * POST /_emdash/api/multisite/sites/:siteId/logo - upload an image into the site's media library as its logo
 *
 * Deployment Admins only.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { siteMediaUrlResolver } from "#api/handlers/shared-media.js";
import { handleSetSiteLogo, handleUploadSiteLogo } from "#api/handlers/site-logo.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { DEFAULT_MAX_UPLOAD_SIZE, siteLogoBody } from "#api/schemas.js";
import { siteSettingsTag } from "#cache/chrome-tags.js";
import { invalidateRouteCache } from "#cache/route-cache.js";

import type { SiteRouter } from "../../../../../middleware/site.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mediaUrls(router: SiteRouter) {
	return async (siteId: string) => {
		const site = await router.siteById(siteId);
		return site ? siteMediaUrlResolver(site.config, createStorage) : null;
	};
}

export const PUT: APIRoute = async ({ params, request, locals, cache }) => {
	const multiSite = multiSiteRequest(locals, "multisite:sites", request);
	if (multiSite instanceof Response) return multiSite;
	const router = locals.emdashMultiSite?.router;
	if (!router) return apiError("NOT_FOUND", "Not found", 404);
	if (!params.siteId) return apiError("MISSING_PARAM", "Missing site id", 400);
	const body = await parseBody(request, siteLogoBody);
	if (isParseError(body)) return body;
	const result = await handleSetSiteLogo(
		multiSite.ctx,
		multiSite.actor,
		params.siteId,
		body.mediaId,
		{ mediaUrls: mediaUrls(router) },
	);
	if (result.success) await invalidateRouteCache(cache, [siteSettingsTag()]);
	return unwrapResult(result);
};

export const POST: APIRoute = async ({ params, request, locals, cache }) => {
	const multiSite = multiSiteRequest(locals, "multisite:sites", request);
	if (multiSite instanceof Response) return multiSite;
	const router = locals.emdashMultiSite?.router;
	if (!router) return apiError("NOT_FOUND", "Not found", 404);
	if (!params.siteId) return apiError("MISSING_PARAM", "Missing site id", 400);
	const maxUploadSize = router.deployment.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE;
	const contentLength = Number(request.headers.get("Content-Length") ?? 0);
	if (contentLength > maxUploadSize) return apiError("PAYLOAD_TOO_LARGE", "Upload too large", 413);
	const form = await request.formData().catch(() => null);
	const entry = form?.get("file");
	if (!(entry instanceof File)) return apiError("NO_FILE", "No file provided", 400);
	const result = await handleUploadSiteLogo(
		multiSite.ctx,
		multiSite.actor,
		params.siteId,
		{ filename: entry.name, type: entry.type, bytes: new Uint8Array(await entry.arrayBuffer()) },
		{
			mediaUrls: mediaUrls(router),
			maxUploadSize,
			storage: async (siteId) => {
				const site = await router.siteById(siteId);
				const options: unknown = site?.config.storage?.config;
				if (typeof createStorage !== "function" || !isRecord(options)) return null;
				return createStorage(options);
			},
		},
	);
	if (result.success) await invalidateRouteCache(cache, [siteSettingsTag()]);
	return unwrapResult(result);
};
