/**
 * POST /_emdash/api/auth/desktop/confirm  (form: token, decision)
 *
 * The browser's answer to the desktop sign-in confirmation page that the
 * OAuth callback shows. "continue" mints the single-use handoff code and
 * answers with a page that opens the app's registered address; "cancel" drops the request.
 * Same-origin form posts only. The browser itself is never signed in here.
 */

import type { APIRoute } from "astro";

import { isSameOriginFormPost } from "#api/csrf.js";
import { getPublicOrigin } from "#api/public-url.js";
import { desktopPageBrand, messagePage, openingAppPage } from "#auth/desktop-handoff-page.js";
import { handoffRedirectUrl, mintHandoffCode, takeConfirmation } from "#auth/desktop-handoff.js";
import { checkRateLimit, getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";
import { AuditRepository } from "#db/repositories/audit.js";

export const prerender = false;

const EXPIRED = "This sign-in has expired or was already used. Start again from the app.";

export const POST: APIRoute = async ({ request, locals }) => {
	const { emdash } = locals;
	const brand = desktopPageBrand(emdash?.config);
	const message = (title: string, text: string, status: number) =>
		messagePage({ brand, title, message: text, status });
	if (!emdash?.db) {
		return message("Sign-in unavailable", "The site is not ready. Try again later.", 500);
	}

	const url = new URL(request.url);
	if (!isSameOriginFormPost(request, url, getPublicOrigin(url, emdash.config))) {
		return message("Sign-in refused", "This request did not come from this site.", 403);
	}
	const type = request.headers.get("content-type") ?? "";
	if (!type.startsWith("application/x-www-form-urlencoded")) {
		return message("Sign-in refused", "Unexpected request.", 415);
	}

	const ip = getClientIp(request, getTrustedProxyHeaders(emdash.config));
	const rateLimit = await checkRateLimit(emdash.db, ip, "desktop/confirm", 10, 60);
	if (!rateLimit.allowed) {
		return message("Too many attempts", "Try again in a minute.", 429);
	}

	const form = await request.formData().catch(() => null);
	const decision = form?.get("decision");
	const confirmation = await takeConfirmation(emdash.db, emdash.config, form?.get("token"));
	if (!confirmation) {
		return message("Sign-in expired", EXPIRED, 400);
	}

	const audit = new AuditRepository(emdash.db);
	const log = (status: "success" | "denied" | "failure", reason?: string) =>
		audit
			.log({
				actorId: confirmation.userId,
				actorIp: ip ?? undefined,
				actorToken: null,
				action: "desktop_sign_in_code",
				resourceType: "user",
				resourceId: confirmation.userId,
				details: { redirect: confirmation.redirect, ...(reason ? { reason } : {}) },
				status,
			})
			.catch((error) => console.error("[desktop-handoff] audit failed:", error));

	if (decision !== "continue") {
		await log("denied", "cancelled");
		return message("Sign-in cancelled", `Nothing was sent to ${brand.appName}.`, 200);
	}

	const user = await emdash.db
		.selectFrom("users")
		.select(["id", "disabled"])
		.where("id", "=", confirmation.userId)
		.executeTakeFirst();
	if (!user || user.disabled) {
		await log("denied", "account_disabled");
		return message("Sign-in refused", "This account can't sign in.", 403);
	}

	const code = await mintHandoffCode(emdash.db, {
		userId: user.id,
		state: confirmation.state,
		challengeHash: confirmation.challengeHash,
	});
	await log("success");
	return openingAppPage({
		brand,
		url: handoffRedirectUrl(confirmation.redirect, code, confirmation.state),
	});
};
