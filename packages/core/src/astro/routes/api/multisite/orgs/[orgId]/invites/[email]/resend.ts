/**
 * POST /_emdash/api/multisite/orgs/:orgId/invites/:email/resend
 *
 * Renews a pending invitation for another 7 days and, with an email provider
 * active, sends the invitation email again.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError, unwrapResult } from "#api/error.js";
import { handleResendInvite } from "#api/handlers/multisite.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const POST: APIRoute = async ({ params, locals, request }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request, { createStorage });
	if (multiSite instanceof Response) return multiSite;
	if (!params.orgId || !params.email)
		return apiError("MISSING_PARAM", "Missing organization or email", 400);
	return unwrapResult(
		await handleResendInvite(
			multiSite.ctx,
			multiSite.actor,
			params.orgId,
			decodeURIComponent(params.email),
		),
	);
};
