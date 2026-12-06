/**
 * GET /_emdash/api/multisite/orgs/:orgId/access - the organization's resource grants, paged
 * POST /_emdash/api/multisite/orgs/:orgId/access - grant a member or team a relation on a resource
 * DELETE /_emdash/api/multisite/orgs/:orgId/access - revoke a grant
 *
 * Granting and revoking need the `multisite:access` scope, and a session that
 * signed in within the last 5 minutes (as creating an IT dashboard token
 * does), so a stolen session or a people-management token can't hand out
 * access.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import {
	handleGrantAccess,
	handleListAccess,
	handleRevokeAccess,
} from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { accessListQuery, accessTupleBody } from "#api/schemas.js";
import { reauthenticationRequired, signedInRecently } from "#auth/deployment-token-guard.js";

/** Null when the request may change access: a token (scoped already), or a fresh session. */
async function freshSignIn(
	locals: App.Locals,
	session: Parameters<typeof signedInRecently>[1],
	multiSite: { ctx: { accounts: Parameters<typeof signedInRecently>[0] }; actor: { id: string } },
): Promise<Response | null> {
	if (locals.tokenScopes) return null;
	if (await signedInRecently(multiSite.ctx.accounts, session, multiSite.actor.id)) return null;
	return reauthenticationRequired("change resource access");
}

export const GET: APIRoute = async ({ params, url, request, locals }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const query = parseQuery(url, accessListQuery);
	if (isParseError(query)) return query;
	const response = unwrapResult(
		await handleListAccess(multiSite.ctx, multiSite.actor, params.orgId, query),
	);
	response.headers.set("Cache-Control", "private, no-store");
	return response;
};

export const POST: APIRoute = async ({ params, request, locals, session }) => {
	const multiSite = multiSiteRequest(locals, "multisite:access", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, accessTupleBody);
	if (isParseError(body)) return body;
	const stale = await freshSignIn(locals, session, multiSite);
	if (stale) return stale;
	return unwrapResult(await handleGrantAccess(multiSite.ctx, multiSite.actor, params.orgId, body));
};

export const DELETE: APIRoute = async ({ params, request, locals, session }) => {
	const multiSite = multiSiteRequest(locals, "multisite:access", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, accessTupleBody);
	if (isParseError(body)) return body;
	const stale = await freshSignIn(locals, session, multiSite);
	if (stale) return stale;
	return unwrapResult(await handleRevokeAccess(multiSite.ctx, multiSite.actor, params.orgId, body));
};
