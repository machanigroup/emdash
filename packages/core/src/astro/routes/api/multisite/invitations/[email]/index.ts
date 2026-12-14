/**
 * GET    /_emdash/api/multisite/invitations/:email?orgId= - one person's access to one company
 * PUT    /_emdash/api/multisite/invitations/:email        - create or update it, repeat-safe
 * DELETE /_emdash/api/multisite/invitations/:email?orgId= - revoke a pending invitation;
 *        with removeAccess=true, also remove a member
 *
 * PUT takes an `Idempotency-Key` (answers kept 24 hours) and `If-Match`
 * (the `etag` last read). Grants need the `multisite:access` scope too.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError } from "#api/error.js";
import {
	handleGetInvitation,
	handleRevokeInvitation,
	handleUpsertInvitation,
	normalizeEmail,
} from "#api/handlers/invitations.js";
import {
	invitationCaller,
	invitationRateLimit,
	invitationResponse,
	requireAccessScope,
	withIdempotency,
} from "#api/invitations-route.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { invitationBody } from "#api/schemas.js";

function emailParam(value: string | undefined): string | null {
	if (!value) return null;
	const email = normalizeEmail(decodeURIComponent(value));
	return email.includes("@") && email.length <= 320 ? email : null;
}

export const GET: APIRoute = async ({ params, locals, request, url }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	const email = emailParam(params.email);
	const orgId = url.searchParams.get("orgId");
	if (!email || !orgId) return apiError("MISSING_PARAM", "Missing email or orgId", 400);
	const limited = await invitationRateLimit(
		multiSite.ctx.accounts,
		invitationCaller(locals),
		"read",
	);
	if (limited) return limited;
	const result = await handleGetInvitation(multiSite.ctx, multiSite.actor, orgId, email);
	const response = invitationResponse(result);
	if (result.success) response.headers.set("ETag", result.data.etag);
	return response;
};

export const PUT: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request, { createStorage });
	if (multiSite instanceof Response) return multiSite;
	const email = emailParam(params.email);
	if (!email) return apiError("MISSING_PARAM", "Missing email", 400);
	const caller = invitationCaller(locals);
	const limited = await invitationRateLimit(multiSite.ctx.accounts, caller, "write");
	if (limited) return limited;
	const text = await request.clone().text();
	const body = await parseBody(request, invitationBody);
	if (isParseError(body)) return body;
	const scopeDenied = requireAccessScope(locals, body);
	if (scopeDenied) return scopeDenied;
	return withIdempotency(
		multiSite.ctx.controlPlane,
		request,
		caller,
		`PUT ${email} ${text}`,
		async () => {
			const result = await handleUpsertInvitation(multiSite.ctx, multiSite.actor, email, body, {
				ifMatch: request.headers.get("If-Match"),
			});
			if (!result.success) return invitationResponse(result);
			const response = invitationResponse(
				{ success: true, data: result.data.invitation },
				result.data.created ? 201 : 200,
			);
			response.headers.set("ETag", result.data.invitation.etag);
			return response;
		},
	);
};

export const DELETE: APIRoute = async ({ params, locals, request, url }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	const email = emailParam(params.email);
	const orgId = url.searchParams.get("orgId");
	if (!email || !orgId) return apiError("MISSING_PARAM", "Missing email or orgId", 400);
	const limited = await invitationRateLimit(
		multiSite.ctx.accounts,
		invitationCaller(locals),
		"write",
	);
	if (limited) return limited;
	const source =
		url.searchParams.get("source") === "console" ? { app: "console" as const } : undefined;
	return invitationResponse(
		await handleRevokeInvitation(multiSite.ctx, multiSite.actor, orgId, email, {
			removeAccess: url.searchParams.get("removeAccess") === "true",
			source,
		}),
	);
};
