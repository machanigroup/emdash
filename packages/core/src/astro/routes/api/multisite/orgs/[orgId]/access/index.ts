/**
 * GET /_emdash/api/multisite/orgs/:orgId/access - the organization's resource grants, paged
 * POST /_emdash/api/multisite/orgs/:orgId/access - grant a member or team a relation on a resource
 * DELETE /_emdash/api/multisite/orgs/:orgId/access - revoke a grant
 *
 * Granting and revoking need either a session that signed in within the last
 * 5 minutes (as creating an IT dashboard token does) or a token that holds
 * the `multisite:access` scope itself, which only an Admin can create, with
 * a fresh sign-in and an expiry. An `admin` token doesn't stand in for it, so
 * a stolen session or another token can't hand out access. Refused attempts
 * are audited.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import {
	auditAccessRefused,
	handleGrantAccess,
	handleListAccess,
	handleRevokeAccess,
} from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody, parseQuery } from "#api/parse.js";
import { accessListQuery, accessTupleBody } from "#api/schemas.js";
import { reauthenticationRequired, signedInRecently } from "#auth/deployment-token-guard.js";

interface AccessWrite {
	object: string;
	relation: string;
	subject: string;
}

/**
 * Null when the request may change access: a token that holds
 * `multisite:access` itself (not through `admin`), or a fresh session.
 * Otherwise the refusal, which is audited.
 */
async function freshSignIn(
	locals: App.Locals,
	session: Parameters<typeof signedInRecently>[1],
	multiSite: Exclude<ReturnType<typeof multiSiteRequest>, Response>,
	orgId: string,
	action: "fga_tuple_write" | "fga_tuple_delete",
	input: AccessWrite,
): Promise<Response | null> {
	let refusal: Response;
	if (locals.tokenScopes) {
		if (locals.tokenScopes.includes("multisite:access")) return null;
		refusal = apiError(
			"INSUFFICIENT_SCOPE",
			"Changing resource access needs a token with the multisite:access scope",
			403,
		);
	} else {
		if (await signedInRecently(multiSite.ctx.accounts, session, multiSite.actor.id)) return null;
		refusal = reauthenticationRequired("change resource access");
	}
	const reason = locals.tokenScopes ? "INSUFFICIENT_SCOPE" : "REAUTHENTICATION_REQUIRED";
	await auditAccessRefused(multiSite.ctx, multiSite.actor, orgId, action, input, reason);
	return refusal;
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
	const stale = await freshSignIn(
		locals,
		session,
		multiSite,
		params.orgId,
		"fga_tuple_write",
		body,
	);
	if (stale) return stale;
	return unwrapResult(await handleGrantAccess(multiSite.ctx, multiSite.actor, params.orgId, body));
};

export const DELETE: APIRoute = async ({ params, request, locals, session }) => {
	const multiSite = multiSiteRequest(locals, "multisite:access", request);
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId) return apiError("MISSING_PARAM", "Missing organization id", 400);
	const body = await parseBody(request, accessTupleBody);
	if (isParseError(body)) return body;
	const stale = await freshSignIn(
		locals,
		session,
		multiSite,
		params.orgId,
		"fga_tuple_delete",
		body,
	);
	if (stale) return stale;
	return unwrapResult(await handleRevokeAccess(multiSite.ctx, multiSite.actor, params.orgId, body));
};
