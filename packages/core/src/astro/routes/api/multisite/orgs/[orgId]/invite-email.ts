/**
 * GET /_emdash/api/multisite/orgs/:orgId/invite-email?role=30&email=… - the invitation email, rendered, without sending it
 * POST /_emdash/api/multisite/orgs/:orgId/invite-email - sends the signed-in admin a test copy
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handlePreviewInviteEmail, handleSendTestInviteEmail } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { inviteEmailPreviewQuery, inviteEmailTestBody } from "#api/schemas.js";

export const GET: APIRoute = async ({ params, locals, request, url }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request, { createStorage });
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const query = parseQuery(url, inviteEmailPreviewQuery);
	if (isParseError(query)) return query;
	return unwrapResult(
		await handlePreviewInviteEmail(multiSite.ctx, multiSite.actor, params.orgId, query),
	);
};

export const POST: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:settings", request, { createStorage });
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, inviteEmailTestBody);
	if (isParseError(body)) return body;
	return unwrapResult(
		await handleSendTestInviteEmail(multiSite.ctx, multiSite.actor, params.orgId, body),
	);
};
