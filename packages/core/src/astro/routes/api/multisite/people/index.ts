/**
 * GET /_emdash/api/multisite/people - everyone on the admin host with their organizations, roles, and last sign-in
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { handleListPeople } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { peopleListQuery } from "#api/schemas.js";
import { sessionPolicy } from "#auth/user-sessions.js";

export const GET: APIRoute = async ({ url, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	const query = parseQuery(url, peopleListQuery);
	if (isParseError(query)) return query;
	return unwrapResult(
		await handleListPeople(multiSite.ctx, multiSite.actor, {
			...query,
			idleTimeoutMs: sessionPolicy(locals.emdashMultiSite?.config).idleTimeoutMs,
		}),
	);
};
