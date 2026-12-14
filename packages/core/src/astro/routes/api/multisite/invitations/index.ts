/**
 * GET /_emdash/api/multisite/invitations
 *
 * Invitations and memberships across the companies the caller manages:
 * `state` (pending, member, expired or all; pending by default), `orgId`,
 * `q` (part of an email), `cursor` and `limit` (at most 100).
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { handleListInvitations } from "#api/handlers/invitations.js";
import {
	invitationCaller,
	invitationRateLimit,
	invitationResponse,
} from "#api/invitations-route.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { invitationListQuery } from "#api/schemas.js";

export const GET: APIRoute = async ({ locals, request, url }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request);
	if (multiSite instanceof Response) return multiSite;
	const limited = await invitationRateLimit(
		multiSite.ctx.accounts,
		invitationCaller(locals),
		"read",
	);
	if (limited) return limited;
	const query = parseQuery(url, invitationListQuery);
	if (isParseError(query)) return query;
	return invitationResponse(await handleListInvitations(multiSite.ctx, multiSite.actor, query));
};
