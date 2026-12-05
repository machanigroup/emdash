/**
 * GET /_emdash/api/multisite/refs
 *
 * Database and storage names a new site can use. Deployment Admins only.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import { handleSiteRefs } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const GET: APIRoute = ({ locals, request }) => {
	const scoped = multiSiteRequest(locals, "multisite:read", request);
	if (scoped instanceof Response) return scoped;
	return unwrapResult(handleSiteRefs(scoped.ctx, scoped.actor));
};
