/**
 * POST /_emdash/api/auth/desktop/exchange  { code, state, code_verifier }
 *
 * Redeems a desktop handoff code in the desktop app's web view and signs that
 * web view in with the normal session cookie. Same-origin only: the Origin
 * header must be this site.
 *
 * A JSON body gets 204 on success. A form post (the app's small form) is
 * redirected to the admin on success and to the sign-in page on failure.
 */

import type { APIRoute } from "astro";

import { isSameOriginFormPost } from "#api/csrf.js";
import { apiError } from "#api/error.js";
import { getPublicOrigin } from "#api/public-url.js";
import { redeemHandoffCode } from "#auth/desktop-handoff.js";
import {
	checkRateLimit,
	getClientIp,
	isSignInLocked,
	recordSignInFailure,
} from "#auth/rate-limit.js";
import { startUserSession } from "#auth/start-user-session.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";
import { AuditRepository } from "#db/repositories/audit.js";

import { SESSION_UNAVAILABLE_MESSAGE } from "../../../../session-user.js";

export const prerender = false;

const ADMIN_PATH = "/_emdash/admin";
const FAILED_MESSAGE = "That sign-in from the app didn't finish. Try again from the app.";

async function readBody(
	request: Request,
): Promise<{ code: unknown; state: unknown; verifier: unknown; form: boolean }> {
	const type = request.headers.get("content-type") ?? "";
	if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
		const form = await request.formData().catch(() => null);
		return {
			code: form?.get("code"),
			state: form?.get("state"),
			verifier: form?.get("code_verifier"),
			form: true,
		};
	}
	if (!type.startsWith("application/json")) {
		return { code: undefined, state: undefined, verifier: undefined, form: false };
	}
	const body: unknown = await request.json().catch(() => null);
	if (!body || typeof body !== "object") {
		return { code: undefined, state: undefined, verifier: undefined, form: false };
	}
	return {
		code: "code" in body ? body.code : undefined,
		state: "state" in body ? body.state : undefined,
		verifier: "code_verifier" in body ? body.code_verifier : undefined,
		form: false,
	};
}

function seeOther(location: string): Response {
	return new Response(null, {
		status: 303,
		headers: { Location: location, "Cache-Control": "no-store" },
	});
}

export const POST: APIRoute = async ({ request, locals, session }) => {
	const { emdash } = locals;
	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	const url = new URL(request.url);
	const publicOrigin = getPublicOrigin(url, emdash.config);
	if (!isSameOriginFormPost(request, url, publicOrigin)) {
		return apiError("CSRF_REJECTED", "Cross-origin request blocked", 403);
	}

	const ip = getClientIp(request, getTrustedProxyHeaders(emdash.config));
	const rateLimit = await checkRateLimit(emdash.db, ip, "desktop/exchange", 10, 60);
	if (!rateLimit.allowed || (await isSignInLocked(emdash.db, ip))) {
		return apiError("RATE_LIMITED", "Too many sign-in attempts. Try again later.", 429);
	}

	const body = await readBody(request);
	const fail = (status: number, code: string, message: string) =>
		body.form
			? seeOther(
					`/_emdash/admin/login?error=${code.toLowerCase()}&message=${encodeURIComponent(message)}`,
				)
			: apiError(code, message, status);

	if (!session) {
		return fail(500, "SERVER_ERROR", SESSION_UNAVAILABLE_MESSAGE);
	}

	const audit = new AuditRepository(emdash.db);
	const result = await redeemHandoffCode(emdash.db, body);
	if (!result.ok) {
		await recordSignInFailure(emdash.db, { ip, endpoint: "desktop/exchange" }).catch((error) =>
			console.error("[desktop-handoff] counting the failure failed:", error),
		);
		await audit
			.log({
				actorId: result.userId,
				actorIp: ip ?? undefined,
				actorToken: null,
				action: "desktop_sign_in",
				resourceType: "user",
				resourceId: result.userId,
				details: { reason: result.reason },
				status:
					result.reason === "state_mismatch" || result.reason === "verifier_mismatch"
						? "denied"
						: "failure",
			})
			.catch((error) => console.error("[desktop-handoff] audit failed:", error));
		return fail(400, "INVALID_CODE", FAILED_MESSAGE);
	}

	const user = await emdash.db
		.selectFrom("users")
		.select(["id", "disabled"])
		.where("id", "=", result.userId)
		.executeTakeFirst();
	if (!user || user.disabled) {
		await recordSignInFailure(emdash.db, { ip, endpoint: "desktop/exchange" }).catch((error) =>
			console.error("[desktop-handoff] counting the failure failed:", error),
		);
		await audit
			.log({
				actorId: result.userId,
				actorIp: ip ?? undefined,
				actorToken: null,
				action: "desktop_sign_in",
				resourceType: "user",
				resourceId: result.userId,
				details: { reason: "account_disabled" },
				status: "denied",
			})
			.catch((error) => console.error("[desktop-handoff] audit failed:", error));
		return fail(403, "ACCOUNT_DISABLED", FAILED_MESSAGE);
	}

	await startUserSession(emdash.db, session, user.id, {
		method: "oauth",
		request,
		config: emdash.config,
	});
	await audit
		.log({
			actorId: user.id,
			actorIp: ip ?? undefined,
			actorToken: null,
			action: "desktop_sign_in",
			resourceType: "user",
			resourceId: user.id,
			status: "success",
		})
		.catch((error) => console.error("[desktop-handoff] audit failed:", error));

	if (body.form) return seeOther(ADMIN_PATH);
	return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
};
