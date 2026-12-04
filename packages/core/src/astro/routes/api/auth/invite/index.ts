/**
 * POST /_emdash/api/auth/invite
 *
 * Create an invite for a new user. Admin only.
 *
 * When an email provider is configured (via the plugin email pipeline),
 * the invite email is sent automatically.
 * When no provider is configured, returns the invite URL for the admin
 * to share manually (copy-link fallback).
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { createInviteToken, InviteError, Role } from "@emdash-cms/auth";
import { createKyselyAdapter } from "@emdash-cms/auth/adapters/kysely";

import { resolveEmailLocale } from "#api/email-locale.js";
import { apiError, apiSuccess, handleError } from "#api/error.js";
import { composeInviteEmail, inviteEmailBrand, inviteEmailProvider } from "#api/invite-email.js";
import { isParseError, parseBody } from "#api/parse.js";
import { inviteCreateBody } from "#api/schemas.js";
import { resolveSiteTitle } from "#api/site-title.js";
import { getSiteBaseUrl } from "#api/site-url.js";
import { OptionsRepository } from "#db/repositories/options.js";

/** How long an invitation link lasts, as `@emdash-cms/auth` stores it. */
const INVITE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

export const POST: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	if (!user || user.role < Role.ADMIN) {
		return apiError("FORBIDDEN", "Admin privileges required", 403);
	}

	const adapter = createKyselyAdapter(emdash.db);

	try {
		const body = await parseBody(request, inviteCreateBody);
		if (isParseError(body)) return body;

		// Default to AUTHOR role if not specified (Zod validates the level)
		const role = body.role ?? Role.AUTHOR;

		// Get site config for invite email
		const options = new OptionsRepository(emdash.db);
		const siteOptions = await options.getMany<string>([
			"site:title",
			"emdash:site_title",
			"emdash:locale",
		]);
		const siteName =
			resolveSiteTitle(siteOptions.get("site:title"), siteOptions.get("emdash:site_title")) ||
			"EmDash";

		// Use the configured site URL (stored option as fallback) to prevent Host header spoofing in invite emails
		const baseUrl = await getSiteBaseUrl(emdash.db, request, emdash.config);

		// Build email sender from the plugin pipeline (if available)
		const emailSend = emdash.email?.isAvailable()
			? (message: { to: string; subject: string; text: string; html?: string }) =>
					emdash.email!.send(message, "system")
			: undefined;

		const result = await createInviteToken({ baseUrl }, adapter, body.email, role, user.id);

		if (emailSend) {
			// The branded invitation email, in the site's language (or the inviter's).
			const emailLocale = resolveEmailLocale(siteOptions.get("emdash:locale"), request);
			const inviter = await emdash.db
				.selectFrom("users")
				.select(["name", "email"])
				.where("id", "=", user.id)
				.executeTakeFirst();
			const message = await composeInviteEmail({
				to: result.email,
				url: result.url,
				locale: emailLocale,
				brand: inviteEmailBrand(emdash.config, new URL(baseUrl).origin, siteName),
				companies: [],
				values: {
					organizationName: siteName,
					inviterName: inviter?.name || inviter?.email || null,
					role,
					provider: inviteEmailProvider(emdash.config),
					kind: "invite",
					expiresAt: new Date(Date.now() + INVITE_EXPIRY_MS),
				},
			});
			await emailSend(message);
			return apiSuccess({
				success: true,
				message: `Invite sent to ${body.email}`,
			});
		}

		// No email provider — return the invite URL for manual sharing
		return apiSuccess(
			{
				success: true,
				message: "Invite created. No email provider configured — share the link manually.",
				inviteUrl: result.url,
			},
			200,
		);
	} catch (error) {
		if (error instanceof InviteError) {
			const statusMap: Record<string, number> = {
				user_exists: 409,
				invalid_token: 400,
				token_expired: 400,
			};
			return apiError(error.code.toUpperCase(), error.message, statusMap[error.code] ?? 400);
		}

		return handleError(error, "Failed to create invite", "INVITE_CREATE_ERROR");
	}
};
