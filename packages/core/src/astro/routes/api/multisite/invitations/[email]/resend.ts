/**
 * POST /_emdash/api/multisite/invitations/:email/resend?orgId=
 *
 * Renews a pending or expired invitation for 7 days and emails it again,
 * within the invitation email limits. Takes an `Idempotency-Key`.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

export const prerender = false;

import { apiError } from "#api/error.js";
import { handleResendInvitation, normalizeEmail } from "#api/handlers/invitations.js";
import {
	invitationCaller,
	invitationRateLimit,
	invitationResponse,
	withIdempotency,
} from "#api/invitations-route.js";
import { multiSiteRequest } from "#api/multisite-route.js";

export const POST: APIRoute = async ({ params, locals, request, url }) => {
	const multiSite = multiSiteRequest(locals, "multisite:people", request, { createStorage });
	if (multiSite instanceof Response) return multiSite;
	const email = params.email ? normalizeEmail(decodeURIComponent(params.email)) : "";
	const orgId = url.searchParams.get("orgId");
	if (!email || !orgId) return apiError("MISSING_PARAM", "Missing email or orgId", 400);
	const caller = invitationCaller(locals);
	const limited = await invitationRateLimit(multiSite.ctx.accounts, caller, "write");
	if (limited) return limited;
	const source =
		url.searchParams.get("source") === "console" ? { app: "console" as const } : undefined;
	return withIdempotency(
		multiSite.ctx.controlPlane,
		request,
		caller,
		`RESEND ${orgId} ${email}`,
		async () =>
			invitationResponse(
				await handleResendInvitation(multiSite.ctx, multiSite.actor, orgId, email, { source }),
			),
	);
};
