/**
 * GET /_emdash/api/multisite/roles
 *
 * The plain role catalogue: each role's name, what it allows, the EmDash role
 * it is, and where it can be set. The same for every caller.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { multiSiteRequest } from "#api/multisite-route.js";

import { ROLE_CATALOGUE } from "../../../../multisite/role-catalogue.js";

export const GET: APIRoute = async ({ locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:read", request);
	if (multiSite instanceof Response) return multiSite;
	const response = unwrapResult({ success: true, data: { items: ROLE_CATALOGUE } });
	response.headers.set("Cache-Control", "private, max-age=300");
	return response;
};
