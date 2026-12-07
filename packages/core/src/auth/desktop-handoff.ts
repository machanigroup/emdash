/**
 * Desktop sign-in handoff
 *
 * A desktop app that shows the admin in its own web view can't run Google
 * sign-in there: Google refuses embedded web views, and a sign-in finished in
 * the system browser signs in the browser, not the app. The handoff carries a
 * finished sign-in from the browser to the app:
 *
 * 1. The app opens `/_emdash/api/auth/desktop/start?redirect=<scheme>&state=<random>
 *    &code_challenge=<S256>&code_challenge_method=S256` in the system browser.
 *    The redirect must be one the site lists in `desktopSignIn.redirects`;
 *    the state and the PKCE verifier behind the challenge are the app's own.
 * 2. The normal OAuth sign-in runs in the browser. At the callback, instead of
 *    signing the browser in, the site mints a single-use handoff code bound to
 *    the user and the state, and sends the browser to `<redirect>?code=...&state=...`.
 * 3. The app checks the state, then posts the code, the state and the PKCE
 *    verifier from its web view to `/_emdash/api/auth/desktop/exchange` on the
 *    site's origin, which signs the web view in. Another app that claims the
 *    same scheme and catches the code can't redeem it without the verifier.
 *
 * Codes live in `auth_challenges` (type `desktop_handoff`) as SHA-256 hashes
 * with hashes of the state and the challenge, expire after 60 seconds, and are
 * deleted by the first exchange that presents them, whether it succeeds or not.
 */

import { secureCompare } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import type { Database } from "../database/types.js";

/** How long a handoff code can be exchanged. */
export const DESKTOP_HANDOFF_CODE_TTL_MS = 60 * 1000;

/** How long a desktop sign-in started in the browser can take to reach the callback. */
export const DESKTOP_HANDOFF_PENDING_TTL_MS = 10 * 60 * 1000;

/** The `auth_challenges` type for handoff codes. */
export const DESKTOP_HANDOFF_TYPE = "desktop_handoff";

/** Holds the desktop redirect and state between `desktop/start` and the OAuth callback. */
export const DESKTOP_HANDOFF_COOKIE = "emdash_desktop_handoff";

/** Covers `desktop/start`, the OAuth start and the OAuth callback. */
export const DESKTOP_HANDOFF_COOKIE_PATH = "/_emdash/api/auth/";

/** The provider the desktop handoff signs in with. */
export const DESKTOP_HANDOFF_PROVIDER = "google";

const STATE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636: an S256 challenge is the unpadded base64url SHA-256 of the verifier. */
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 section 4.1: 43 to 128 unreserved characters. */
const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/;
const TRAILING_PADDING = /=+$/;

/** Schemes a desktop redirect can never use: they would open a page, not an app. */
const WEB_SCHEMES = new Set([
	"http",
	"https",
	"javascript",
	"data",
	"file",
	"blob",
	"about",
	"ws",
	"wss",
]);

export interface DesktopSignInConfig {
	/**
	 * The custom-scheme addresses a desktop app registered for sign-in, such as
	 * `"myapp://auth"`. Only these can receive a handoff code; with none, the
	 * desktop handoff routes answer 404.
	 */
	redirects: string[];
}

/** Whether `state` is shaped like a state a desktop app may send. */
export function isDesktopState(state: unknown): state is string {
	return typeof state === "string" && STATE_PATTERN.test(state);
}

/** Whether `challenge` is shaped like an S256 PKCE challenge. */
export function isPkceChallenge(challenge: unknown): challenge is string {
	return typeof challenge === "string" && CHALLENGE_PATTERN.test(challenge);
}

/** Whether `verifier` is shaped like a PKCE verifier. */
export function isPkceVerifier(verifier: unknown): verifier is string {
	return typeof verifier === "string" && VERIFIER_PATTERN.test(verifier);
}

/** The S256 challenge for `verifier`: unpadded base64url of its SHA-256. */
export async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return toBase64Url(new Uint8Array(digest));
}

/** Whether `code` is shaped like a code this module mints. */
export function isHandoffCode(code: unknown): code is string {
	return typeof code === "string" && CODE_PATTERN.test(code);
}

/**
 * Whether `redirect` is a custom-scheme address with no query or fragment.
 * Web schemes are refused, so a handoff code never reaches a web page.
 */
export function isCustomSchemeRedirect(redirect: string): boolean {
	let url: URL;
	try {
		url = new URL(redirect);
	} catch {
		return false;
	}
	const scheme = url.protocol.slice(0, -1);
	if (!SCHEME_PATTERN.test(scheme) || WEB_SCHEMES.has(scheme)) return false;
	if (url.username || url.password || url.search || url.hash) return false;
	return redirect.startsWith(`${scheme}:`);
}

/** The redirects a site allows, from its config; invalid entries are dropped. */
export function allowedDesktopRedirects(config: unknown): string[] {
	if (!config || typeof config !== "object" || !("desktopSignIn" in config)) return [];
	const desktop = config.desktopSignIn;
	if (!desktop || typeof desktop !== "object" || !("redirects" in desktop)) return [];
	const { redirects } = desktop;
	if (!Array.isArray(redirects)) return [];
	return redirects.filter((r): r is string => typeof r === "string" && isCustomSchemeRedirect(r));
}

/** Whether `redirect` is exactly one of the site's registered desktop redirects. */
export function isAllowedDesktopRedirect(config: unknown, redirect: unknown): redirect is string {
	return typeof redirect === "string" && allowedDesktopRedirects(config).includes(redirect);
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(TRAILING_PADDING, "");
}

function fromBase64Url(value: string): string | null {
	try {
		return atob(value.replaceAll("-", "+").replaceAll("_", "/"));
	} catch {
		return null;
	}
}

async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The cookie value that carries a desktop sign-in from `desktop/start` to the callback. */
export function encodePendingHandoff(redirect: string, state: string, challenge: string): string {
	return `${toBase64Url(new TextEncoder().encode(redirect))}.${state}.${challenge}`;
}

/**
 * The redirect and state a pending desktop sign-in cookie carries, or null
 * when the cookie is malformed or names a redirect the site no longer allows.
 */
export function decodePendingHandoff(
	config: unknown,
	value: string | undefined,
): { redirect: string; state: string; challenge: string } | null {
	if (!value) return null;
	const parts = value.split(".");
	if (parts.length !== 3) return null;
	const [encoded = "", state, challenge] = parts;
	const redirect = fromBase64Url(encoded);
	if (
		!redirect ||
		!isDesktopState(state) ||
		!isPkceChallenge(challenge) ||
		!isAllowedDesktopRedirect(config, redirect)
	) {
		return null;
	}
	return { redirect, state, challenge };
}

/** `redirect` with the code and state added, for the browser to open the app. */
export function handoffRedirectUrl(redirect: string, code: string, state: string): string {
	const url = new URL(redirect);
	url.searchParams.set("code", code);
	url.searchParams.set("state", state);
	return url.toString();
}

/**
 * Mints a handoff code for `userId`, bound to the desktop app's `state` and
 * PKCE `challenge`. Only hashes are stored. Expired codes are removed on the way.
 */
export async function mintHandoffCode(
	db: Kysely<Database>,
	input: { userId: string; state: string; challenge: string; now?: number },
): Promise<string> {
	const now = input.now ?? Date.now();
	const code = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
	await db
		.deleteFrom("auth_challenges")
		.where("type", "=", DESKTOP_HANDOFF_TYPE)
		.where("expires_at", "<", new Date(now).toISOString())
		.execute();
	await db
		.insertInto("auth_challenges")
		.values({
			challenge: await sha256Hex(code),
			type: DESKTOP_HANDOFF_TYPE,
			user_id: input.userId,
			data: JSON.stringify({
				state: await sha256Hex(input.state),
				challenge: await sha256Hex(input.challenge),
			}),
			expires_at: new Date(now + DESKTOP_HANDOFF_CODE_TTL_MS).toISOString(),
		})
		.execute();
	return code;
}

export type RedeemResult =
	| { ok: true; userId: string }
	| {
			ok: false;
			reason: "invalid" | "expired" | "state_mismatch" | "verifier_mismatch";
			userId?: string;
	  };

/**
 * Redeems a handoff code: deletes it, then checks its expiry, state and PKCE
 * verifier. A code is deleted by the first request that presents it, so it can
 * never be used twice, and a wrong state or verifier uses it up too. A request
 * without a well-formed verifier is refused before the code is looked up.
 */
export async function redeemHandoffCode(
	db: Kysely<Database>,
	input: { code: unknown; state: unknown; verifier: unknown; now?: number },
): Promise<RedeemResult> {
	if (
		!isHandoffCode(input.code) ||
		!isDesktopState(input.state) ||
		!isPkceVerifier(input.verifier)
	) {
		return { ok: false, reason: "invalid" };
	}
	const hash = await sha256Hex(input.code);
	const row = await db
		.selectFrom("auth_challenges")
		.select(["user_id", "data", "expires_at"])
		.where("challenge", "=", hash)
		.where("type", "=", DESKTOP_HANDOFF_TYPE)
		.executeTakeFirst();
	if (!row) return { ok: false, reason: "invalid" };

	const deleted = await db
		.deleteFrom("auth_challenges")
		.where("challenge", "=", hash)
		.where("type", "=", DESKTOP_HANDOFF_TYPE)
		.executeTakeFirst();
	// Another request redeemed it between the read and the delete.
	if (Number(deleted.numDeletedRows) !== 1 || !row.user_id) {
		return { ok: false, reason: "invalid" };
	}

	const userId = row.user_id;
	if (new Date(row.expires_at).getTime() < (input.now ?? Date.now())) {
		return { ok: false, reason: "expired", userId };
	}

	let storedState: unknown = null;
	let storedChallenge: unknown = null;
	try {
		const parsed: unknown = JSON.parse(row.data ?? "null");
		if (parsed && typeof parsed === "object") {
			if ("state" in parsed) storedState = parsed.state;
			if ("challenge" in parsed) storedChallenge = parsed.challenge;
		}
	} catch {
		// Unreadable data matches nothing below.
	}
	if (
		typeof storedState !== "string" ||
		!secureCompare(storedState, await sha256Hex(input.state))
	) {
		return { ok: false, reason: "state_mismatch", userId };
	}
	const presented = await sha256Hex(await pkceChallenge(input.verifier));
	if (typeof storedChallenge !== "string" || !secureCompare(storedChallenge, presented)) {
		return { ok: false, reason: "verifier_mismatch", userId };
	}
	return { ok: true, userId };
}
