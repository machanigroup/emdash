/**
 * Roll another site's entry back to an earlier version, from the shared
 * admin's Audit history, without switching to that site first.
 *
 * GET  /_emdash/api/multisite/sites/:siteId/revisions/:revisionId/rollback
 *   The version, its author, and what's live now.
 * POST /_emdash/api/multisite/sites/:siteId/revisions/:revisionId/rollback
 *   Restore the version and publish it. Body: { publish?: boolean, overrideLock?: boolean }.
 *
 * Needs content:rollback on that site: its Admins and Deployment Admins.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import {
	handleOnSiteAsMember,
	handleRevisionRollback,
	handleRevisionRollbackPreview,
	type SiteRunner,
} from "#api/handlers/revision-rollback.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseOptionalBody } from "#api/parse.js";
import { revisionRollbackBody } from "#api/schemas.js";
import { invalidateRouteCache } from "#cache/route-cache.js";

function siteRunner(locals: App.Locals): SiteRunner | null {
	const multiSite = locals.emdashMultiSite;
	const runOnSite = multiSite?.runOnSite;
	if (!multiSite || !runOnSite) return null;
	return async (siteId, fn) => {
		const site = await multiSite.router.siteById(siteId);
		return site ? runOnSite(site, fn) : null;
	};
}

export const GET: APIRoute = async ({ params, locals, request }) => {
	const scoped = multiSiteRequest(locals, "admin", request);
	if (scoped instanceof Response) return scoped;
	const runner = siteRunner(locals);
	if (!runner) return apiError("NOT_FOUND", "Not found", 404);
	if (!params.siteId || !params.revisionId) {
		return apiError("MISSING_PARAM", "Missing site or revision id", 400);
	}
	const revisionId = params.revisionId;
	const response = unwrapResult(
		await handleOnSiteAsMember(scoped.ctx, scoped.actor, params.siteId, runner, (site, user) =>
			handleRevisionRollbackPreview(site, user, revisionId),
		),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};

export const POST: APIRoute = async ({ params, request, locals, cache }) => {
	const multiSite = multiSiteRequest(locals, "admin", request);
	if (multiSite instanceof Response) return multiSite;
	const runner = siteRunner(locals);
	if (!runner) return apiError("NOT_FOUND", "Not found", 404);
	if (!params.siteId || !params.revisionId) {
		return apiError("MISSING_PARAM", "Missing site or revision id", 400);
	}
	const body = await parseOptionalBody(request, revisionRollbackBody, {});
	if (isParseError(body)) return body;
	const revisionId = params.revisionId;

	const result = await handleOnSiteAsMember(
		multiSite.ctx,
		multiSite.actor,
		params.siteId,
		runner,
		(site, user) =>
			handleRevisionRollback(site, user, revisionId, {
				publish: body.publish ?? true,
				overrideLock: body.overrideLock,
			}),
	);
	if (result.success && result.data.published) {
		await invalidateRouteCache(cache, [result.data.collection, result.data.entryId]);
	}
	return unwrapResult(result);
};
