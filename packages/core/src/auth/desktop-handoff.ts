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
 * 2. The OAuth start stores the redirect, the state and the challenge's hash
 *    server-side, keyed by its own OAuth `state`, and asks Google to show the
 *    account chooser (`prompt=select_account`).
 * 3. The callback reads them back through the verified OAuth state and shows a
 *    confirmation page in the browser ("Sign in to <app> on this computer as
 *    <email>?"). Only its POST mints the single-use handoff code and sends the
 *    browser to `<redirect>?code=...&state=...`. The browser itself stays
 *    signed out.
 * 4. The app checks the state, then posts the code, the state and the PKCE
 *    verifier from its web view to `/_emdash/api/auth/desktop/exchange` on
 *    the site's origin, which signs the web view in.
 *
 * Everything lives in `auth_challenges`, keyed by SHA-256 hashes, and every
 * record is taken with a single `DELETE ... RETURNING`, so none can be used
 * twice. Codes expire after 60 seconds, confirmations after 5 minutes, and
 * pending sign-ins with the OAuth state (10 minutes).
 */

import { secureCompare } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import type { Database } from "../database/types.js";

/** How long a handoff code can be exchanged. */
export const DESKTOP_HANDOFF_CODE_TTL_MS = 60 * 1000;

/** How long the browser's confirmation page stays valid. */
export const DESKTOP_CONFIRM_TTL_MS = 5 * 60 * 1000;

/** How long a desktop sign-in started in the browser can take to reach the callback. */
export const DESKTOP_PENDING_TTL_MS = 10 * 60 * 1000;

/** `auth_challenges` types. */
export const DESKTOP_HANDOFF_TYPE = "desktop_handoff";
export const DESKTOP_PENDING_TYPE = "desktop_pending";
export const DESKTOP_CONFIRM_TYPE = "desktop_confirm";

/** The provider the desktop handoff signs in with. */
export const DESKTOP_HANDOFF_PROVIDER = "google";

/** What the browser's confirmation page calls the app when the site names none. */
export const DEFAULT_DESKTOP_APP_NAME = "the desktop app";

const STATE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636: an S256 challenge is the unpadded base64url SHA-256 of the verifier. */
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 section 4.1: 43 to 128 unreserved characters. */
const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
/**
 * RFC 8252 section 7.1: a private-use scheme, reverse-DNS style, so it names
 * one app: letters and digits with at least one `.` or `-` in it, such as
 * `machanigroup-cms` or `com.example.app`.
 */
const PRIVATE_USE_SCHEME = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/;
const TRAILING_PADDING = /=+$/;
/**
 * Schemes browsers register to open web pages (`x-safari-https`,
 * `googlechrome`, `firefox`, `microsoft-edge`, ...). A handoff code must
 * reach the app, never a page, even if a site lists one of these by mistake.
 */
const BROWSER_SCHEME = /https?|^googlechrome|^firefox|^microsoft-edge|^opera|^brave|^duckduckgo/;

export interface DesktopSignInConfig {
	/**
	 * The private-use scheme addresses (RFC 8252 section 7.1) a desktop app
	 * registered for sign-in, such as `"myapp-cms://auth"`. Only an exact match
	 * can receive a handoff code; with none, the desktop routes answer 404.
	 */
	redirects: string[];
	/** The app's name on the browser's confirmation page. */
	appName?: string;
}

/** The desktop sign-in a site's app asked for, after its checks. */
export interface DesktopRequest {
	redirect: string;
	state: string;
	challenge: string;
}

/** A desktop sign-in waiting for the browser's confirmation. */
export interface DesktopConfirmation {
	userId: string;
	redirect: string;
	state: string;
	challengeHash: string;
}

export function isDesktopState(state: unknown): state is string {
	return typeof state === "string" && STATE_PATTERN.test(state);
}

export function isPkceChallenge(challenge: unknown): challenge is string {
	return typeof challenge === "string" && CHALLENGE_PATTERN.test(challenge);
}

export function isPkceVerifier(verifier: unknown): verifier is string {
	return typeof verifier === "string" && VERIFIER_PATTERN.test(verifier);
}

function isToken(value: unknown): value is string {
	return typeof value === "string" && TOKEN_PATTERN.test(value);
}

/**
 * Whether `redirect` is a private-use scheme address (`scheme://host` or
 * `scheme:/path`) with no credentials, query or fragment.
 */
export function isPrivateUseRedirect(redirect: string): boolean {
	let url: URL;
	try {
		url = new URL(redirect);
	} catch {
		return false;
	}
	const scheme = url.protocol.slice(0, -1);
	if (!PRIVATE_USE_SCHEME.test(scheme) || BROWSER_SCHEME.test(scheme)) return false;
	if (url.username || url.password || url.search || url.hash) return false;
	return redirect.startsWith(`${scheme}:`);
}

function desktopConfig(config: unknown): Partial<DesktopSignInConfig> {
	if (!config || typeof config !== "object" || !("desktopSignIn" in config)) return {};
	const desktop = config.desktopSignIn;
	return desktop && typeof desktop === "object" ? desktop : {};
}

/** The redirects a site registered; entries that aren't private-use addresses are dropped. */
export function allowedDesktopRedirects(config: unknown): string[] {
	const { redirects } = desktopConfig(config);
	if (!Array.isArray(redirects)) return [];
	return redirects.filter((r): r is string => typeof r === "string" && isPrivateUseRedirect(r));
}

/** The app's name for the confirmation page. */
export function desktopAppName(config: unknown): string {
	const { appName } = desktopConfig(config);
	return typeof appName === "string" && appName.trim() ? appName.trim() : DEFAULT_DESKTOP_APP_NAME;
}

/** Whether `redirect` is exactly one of the site's registered redirects. */
export function isAllowedDesktopRedirect(config: unknown, redirect: unknown): redirect is string {
	return typeof redirect === "string" && allowedDesktopRedirects(config).includes(redirect);
}

export type DesktopRequestError = "INVALID_REDIRECT" | "INVALID_STATE" | "INVALID_CHALLENGE";

/** Reads and checks a desktop sign-in request: redirect, state and an S256 challenge. */
export function readDesktopRequest(
	config: unknown,
	params: URLSearchParams,
): { ok: true; request: DesktopRequest } | { ok: false; error: DesktopRequestError } {
	const redirect = params.get("redirect");
	const state = params.get("state");
	const challenge = params.get("code_challenge");
	if (!isAllowedDesktopRedirect(config, redirect)) return { ok: false, error: "INVALID_REDIRECT" };
	if (!isDesktopState(state)) return { ok: false, error: "INVALID_STATE" };
	if (params.get("code_challenge_method") !== "S256" || !isPkceChallenge(challenge)) {
		return { ok: false, error: "INVALID_CHALLENGE" };
	}
	return { ok: true, request: { redirect, state, challenge } };
}

/** `request` as query parameters, for the OAuth start. */
export function desktopRequestParams(request: DesktopRequest): URLSearchParams {
	return new URLSearchParams({
		desktop: "1",
		redirect: request.redirect,
		state: request.state,
		code_challenge: request.challenge,
		code_challenge_method: "S256",
	});
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(TRAILING_PADDING, "");
}

async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
	return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** The S256 challenge for `verifier`: unpadded base64url of its SHA-256. */
export async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return toBase64Url(new Uint8Array(digest));
}

/** How a challenge is stored. */
export function hashChallenge(challenge: string): Promise<string> {
	return sha256Hex(challenge);
}

function readJson(data: string | null): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(data ?? "null");
		return parsed && typeof parsed === "object" ? Object.fromEntries(Object.entries(parsed)) : {};
	} catch {
		return {};
	}
}

/** Takes (deletes and returns) one record, in one statement. */
async function take(db: Kysely<Database>, type: string, key: string) {
	return db
		.deleteFrom("auth_challenges")
		.where("challenge", "=", key)
		.where("type", "=", type)
		.returning(["user_id", "data", "expires_at"])
		.executeTakeFirst();
}

async function clearExpired(db: Kysely<Database>, type: string, now: number): Promise<void> {
	await db
		.deleteFrom("auth_challenges")
		.where("type", "=", type)
		.where("expires_at", "<", new Date(now).toISOString())
		.execute();
}

/**
 * Keeps a desktop request with the OAuth flow it started, keyed by a hash of
 * that flow's OAuth `state`. The app's state is kept as given: the redirect
 * to the app has to carry it back. The challenge is kept as a hash.
 */
export async function savePendingDesktop(
	db: Kysely<Database>,
	oauthState: string,
	request: DesktopRequest,
	now = Date.now(),
): Promise<void> {
	await clearExpired(db, DESKTOP_PENDING_TYPE, now);
	await db
		.insertInto("auth_challenges")
		.values({
			challenge: await sha256Hex(oauthState),
			type: DESKTOP_PENDING_TYPE,
			user_id: null,
			data: JSON.stringify({
				redirect: request.redirect,
				state: request.state,
				challenge: await hashChallenge(request.challenge),
			}),
			expires_at: new Date(now + DESKTOP_PENDING_TTL_MS).toISOString(),
		})
		.execute();
}

/**
 * The desktop request the OAuth flow with `oauthState` was started for, if
 * any; taken, so it can't be read twice. Call it only after the callback has
 * verified `oauthState`.
 */
export async function takePendingDesktop(
	db: Kysely<Database>,
	config: unknown,
	oauthState: string,
	now = Date.now(),
): Promise<{ redirect: string; state: string; challengeHash: string } | null> {
	const row = await take(db, DESKTOP_PENDING_TYPE, await sha256Hex(oauthState));
	if (!row || new Date(row.expires_at).getTime() < now) return null;
	const { redirect, state, challenge } = readJson(row.data);
	if (
		!isAllowedDesktopRedirect(config, redirect) ||
		!isDesktopState(state) ||
		typeof challenge !== "string"
	) {
		return null;
	}
	return { redirect, state, challengeHash: challenge };
}

/** Keeps a signed-in desktop request until the browser confirms it; returns the page's token. */
export async function createConfirmation(
	db: Kysely<Database>,
	input: DesktopConfirmation,
	now = Date.now(),
): Promise<string> {
	const token = randomToken();
	await clearExpired(db, DESKTOP_CONFIRM_TYPE, now);
	await db
		.insertInto("auth_challenges")
		.values({
			challenge: await sha256Hex(token),
			type: DESKTOP_CONFIRM_TYPE,
			user_id: input.userId,
			data: JSON.stringify({
				redirect: input.redirect,
				state: input.state,
				challenge: input.challengeHash,
			}),
			expires_at: new Date(now + DESKTOP_CONFIRM_TTL_MS).toISOString(),
		})
		.execute();
	return token;
}

/** Takes the confirmation behind `token`: null when unknown, used or expired. */
export async function takeConfirmation(
	db: Kysely<Database>,
	config: unknown,
	token: unknown,
	now = Date.now(),
): Promise<DesktopConfirmation | null> {
	if (!isToken(token)) return null;
	const row = await take(db, DESKTOP_CONFIRM_TYPE, await sha256Hex(token));
	if (!row?.user_id || new Date(row.expires_at).getTime() < now) return null;
	const { redirect, state, challenge } = readJson(row.data);
	if (
		!isAllowedDesktopRedirect(config, redirect) ||
		!isDesktopState(state) ||
		typeof challenge !== "string"
	) {
		return null;
	}
	return { userId: row.user_id, redirect, state, challengeHash: challenge };
}

/** `redirect` with the code and state added, for the browser to open the app. */
export function handoffRedirectUrl(redirect: string, code: string, state: string): string {
	const url = new URL(redirect);
	url.searchParams.set("code", code);
	url.searchParams.set("state", state);
	return url.toString();
}

/**
 * Mints a handoff code for `userId`, bound to the app's `state` and the PKCE
 * challenge (given as its hash). Only hashes are stored.
 */
export async function mintHandoffCode(
	db: Kysely<Database>,
	input: { userId: string; state: string; challengeHash: string; now?: number },
): Promise<string> {
	const now = input.now ?? Date.now();
	const code = randomToken();
	await clearExpired(db, DESKTOP_HANDOFF_TYPE, now);
	await db
		.insertInto("auth_challenges")
		.values({
			challenge: await sha256Hex(code),
			type: DESKTOP_HANDOFF_TYPE,
			user_id: input.userId,
			data: JSON.stringify({ state: await sha256Hex(input.state), challenge: input.challengeHash }),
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
 * Redeems a handoff code: takes it in one `DELETE ... RETURNING`, then checks
 * its expiry, state and PKCE verifier. A code can never be used twice, and a
 * wrong state or verifier uses it up too. A request without a well-formed
 * verifier is refused before the code is looked up.
 */
export async function redeemHandoffCode(
	db: Kysely<Database>,
	input: { code: unknown; state: unknown; verifier: unknown; now?: number },
): Promise<RedeemResult> {
	if (!isToken(input.code) || !isDesktopState(input.state) || !isPkceVerifier(input.verifier)) {
		return { ok: false, reason: "invalid" };
	}
	const row = await take(db, DESKTOP_HANDOFF_TYPE, await sha256Hex(input.code));
	if (!row?.user_id) return { ok: false, reason: "invalid" };

	const userId = row.user_id;
	if (new Date(row.expires_at).getTime() < (input.now ?? Date.now())) {
		return { ok: false, reason: "expired", userId };
	}
	const { state, challenge } = readJson(row.data);
	if (typeof state !== "string" || !secureCompare(state, await sha256Hex(input.state))) {
		return { ok: false, reason: "state_mismatch", userId };
	}
	const presented = await hashChallenge(await pkceChallenge(input.verifier));
	if (typeof challenge !== "string" || !secureCompare(challenge, presented)) {
		return { ok: false, reason: "verifier_mismatch", userId };
	}
	return { ok: true, userId };
}
