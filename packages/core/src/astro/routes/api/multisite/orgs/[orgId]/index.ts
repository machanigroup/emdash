/**
 * GET /_emdash/api/multisite/orgs/:orgId - the organization with its sites (and their logos, for deployment Admins), members, and invitations
 * PATCH /_emdash/api/multisite/orgs/:orgId - rename it
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleGetOrg, handleRenameOrg } from "#api/handlers/multisite.js";
import { siteMediaUrlResolver } from "#api/handlers/shared-media.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { orgUpdateBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ params, locals, request }) => {
	const scoped = multiSiteRequest(locals, "multisite:read", request);
	if (scoped instanceof Response) return scoped;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const router = locals.emdashMultiSite?.router;
	return unwrapResult(
		await handleGetOrg(
			scoped.ctx,
			scoped.actor,
			params.orgId,
			router
				? async (siteId) => {
						const site = await router.siteById(siteId);
						return site ? siteMediaUrlResolver(site.config, createStorage) : null;
					}
				: undefined,
		),
	);
};

export const PATCH: APIRoute = async ({ params, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:sites", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, orgUpdateBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleRenameOrg(multiSite.ctx, multiSite.actor, params.orgId, body.name),
	);
};
