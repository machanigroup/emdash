/**
 * The small pages the browser shows during a desktop sign-in: the
 * confirmation before a code is minted, the page that opens the app after
 * Continue, and the other outcomes. One centred card in light and dark, with
 * no scripts and no requests of their own, never framed or cached.
 */

import { escapeHtml } from "../api/escape.js";
import { HEX_COLOR } from "../astro/admin-accent.js";
import { desktopAppName } from "./desktop-handoff.js";

/** How the pages name and colour the app. */
export interface DesktopPageBrand {
	appName: string;
	/** `admin.accentColor` when it is a valid hex colour; null keeps the neutral button. */
	accentColor: string | null;
	/** `admin.logo` when it is a base64 image data URI the page can show without a request; null shows a monogram. */
	logo: string | null;
}

const LOGO_DATA_URI = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_LOGO_LENGTH = 64 * 1024;

/** The app's name and the admin's branding from the deployment config. */
export function desktopPageBrand(config: unknown): DesktopPageBrand {
	const admin =
		config &&
		typeof config === "object" &&
		"admin" in config &&
		config.admin &&
		typeof config.admin === "object"
			? (config.admin as { accentColor?: unknown; logo?: unknown })
			: {};
	const accent =
		typeof admin.accentColor === "string" && HEX_COLOR.test(admin.accentColor)
			? admin.accentColor
			: null;
	const logo =
		typeof admin.logo === "string" &&
		admin.logo.length <= MAX_LOGO_LENGTH &&
		LOGO_DATA_URI.test(admin.logo)
			? admin.logo
			: null;
	return { appName: desktopAppName(config), accentColor: accent, logo };
}

function luminance(color: string): number {
	const hex =
		color.length === 4 ? Array.from(color.slice(1), (c) => c + c).join("") : color.slice(1);
	const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** White on the accent when it reads at 4.5:1 or better, otherwise near-black. */
function textOn(color: string): string {
	return 1.05 / (luminance(color) + 0.05) >= 4.5 ? "#ffffff" : "#111827";
}

/** The escaped name, kept on one line when it is short enough to fit any screen. */
function unbroken(name: string): string {
	const escaped = escapeHtml(name);
	return name.length <= 24 ? escaped.replaceAll(" ", "&nbsp;") : escaped;
}

/** The escaped address, with break opportunities after the @ and before each dot. */
function breakableEmail(email: string): string {
	return escapeHtml(email).replaceAll("@", "@<wbr>").replaceAll(".", "<wbr>.");
}

const WHITESPACE = /\s+/;

function firstCharacter(text: string): string {
	const point = text.codePointAt(0);
	return point === undefined ? "" : String.fromCodePoint(point);
}

function monogram(name: string): string {
	const words = name.split(WHITESPACE).filter(Boolean);
	const letters = words.slice(0, 2).map((word) => firstCharacter(word));
	return letters.join("").toUpperCase() || "?";
}

const STYLE = [
	":root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--line:#e3e5e8;--text:#111827;--muted:#4b5563;--chip:#f3f4f6;--chip-line:#e5e7eb;",
	"--primary:#111827;--on-primary:#fff;--mark:#111827;--on-mark:#fff;--focus:#111827}",
	"@media (prefers-color-scheme:dark){:root{--bg:#0d0e10;--card:#17191c;--line:#2b2e33;--text:#f3f4f6;--muted:#b4b8bf;--chip:#212428;--chip-line:#33373d;",
	"--primary:#f3f4f6;--on-primary:#111827;--mark:#f3f4f6;--on-mark:#111827;--focus:#f3f4f6}}",
	"*{box-sizing:border-box}",
	"html,body{margin:0;min-height:100%}",
	"body{min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:1.5rem 1rem;background:var(--bg);color:var(--text);",
	"font:16px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}",
	"main{width:100%;max-width:26rem;background:var(--card);border:1px solid var(--line);border-radius:1rem;padding:2rem 1.75rem;",
	"box-shadow:0 1px 2px rgb(0 0 0/.04),0 8px 24px rgb(0 0 0/.06)}",
	"@media (max-width:360px){main{padding:1.5rem 1.25rem}}",
	".app{display:flex;align-items:center;gap:.625rem;margin:0 0 1.5rem;font-size:.875rem;font-weight:600;color:var(--muted)}",
	".mark{flex:none;display:grid;place-items:center;width:2rem;height:2rem;border-radius:.5rem;background:var(--mark);color:var(--on-mark);",
	"font-size:.75rem;font-weight:700;letter-spacing:.02em}",
	".logo{flex:none;display:block;height:2rem;width:auto;max-width:6rem;object-fit:contain}",
	".app span{min-width:0;overflow-wrap:anywhere}",
	"h1{margin:0;font-size:1.375rem;line-height:1.3;font-weight:650;letter-spacing:-.01em;text-wrap:balance;overflow-wrap:anywhere}",
	"p{margin:.75rem 0 0;color:var(--muted)}",
	".account{margin:1.25rem 0 0}",
	".label{display:block;font-size:.8125rem;color:var(--muted);margin:0 0 .375rem}",
	".chip{display:flex;align-items:center;gap:.625rem;padding:.5rem .875rem .5rem .5rem;border-radius:.875rem;background:var(--chip);border:1px solid var(--chip-line);",
	"font-weight:600;font-size:.9375rem;line-height:1.35}",
	".chip b{flex:none;display:grid;place-items:center;width:1.75rem;height:1.75rem;border-radius:50%;background:var(--card);border:1px solid var(--chip-line);",
	"font-size:.8125rem;color:var(--muted)}",
	".chip span{min-width:0;overflow-wrap:anywhere}",
	".actions{display:flex;flex-direction:row-reverse;justify-content:flex-start;gap:.75rem;margin-top:1.75rem}",
	"@media (max-width:400px){.actions{flex-direction:column}}",
	".btn{flex:1 1 0;display:inline-flex;align-items:center;justify-content:center;min-height:2.875rem;padding:.625rem 1.25rem;border-radius:.625rem;",
	"font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer;border:1px solid var(--line);background:var(--card);color:var(--text)}",
	".btn:hover{background:var(--chip)}",
	".primary{border-color:transparent;background:var(--primary);color:var(--on-primary)}",
	".primary:hover{background:var(--primary);filter:brightness(.92)}",
	"@media (prefers-color-scheme:dark){.primary:hover{filter:brightness(1.08)}}",
	".btn:focus-visible{outline:3px solid var(--focus);outline-offset:2px}",
	".note{margin-top:1rem;font-size:.875rem;text-align:center}",
	".close{margin-top:1.25rem;padding-top:1rem;border-top:1px solid var(--line);font-size:.875rem}",
	"@media (prefers-reduced-motion:no-preference){.btn{transition:background-color .15s,filter .15s}}",
].join("");

function accentStyle(brand: DesktopPageBrand): string {
	if (!brand.accentColor) return "";
	const vars = `--primary:${brand.accentColor};--on-primary:${textOn(brand.accentColor)};--mark:${brand.accentColor};--on-mark:${textOn(brand.accentColor)}`;
	return `:root{${vars}}@media (prefers-color-scheme:dark){:root{${vars}}}`;
}

function header(brand: DesktopPageBrand): string {
	const mark = brand.logo
		? `<img class="logo" src="${escapeHtml(brand.logo)}" alt="">`
		: `<span class="mark" aria-hidden="true">${escapeHtml(monogram(brand.appName))}</span>`;
	return `<div class="app">${mark}<span>${escapeHtml(brand.appName)}</span></div>`;
}

function page(input: {
	title: string;
	body: string;
	status: number;
	brand: DesktopPageBrand;
	formAction: string;
	referrerPolicy: "same-origin" | "no-referrer";
	head?: string;
}): Response {
	const { brand } = input;
	const html =
		`<!doctype html><html lang="en"><head><meta charset="utf-8">` +
		`<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
		`<meta name="color-scheme" content="light dark">${input.head ?? ""}` +
		`<title>${escapeHtml(input.title)}</title><style>${STYLE}${accentStyle(brand)}</style></head>` +
		`<body><main>${header(brand)}${input.body}</main></body></html>`;
	const images = brand.logo ? " img-src data:;" : "";
	return new Response(html, {
		status: input.status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline';${images} form-action ${input.formAction}; frame-ancestors 'none'; base-uri 'none'`,
			"X-Frame-Options": "DENY",
			// Not "no-referrer" on the confirmation: its form posts to /desktop/confirm, which requires the form's
			// Origin header, and under no-referrer browsers send `Origin: null` even to the same origin, so
			// Continue was refused with CSRF_REJECTED. "same-origin" keeps the Origin on that POST and still
			// sends no referrer to any other site (the same reason as the OAuth consent page).
			"Referrer-Policy": input.referrerPolicy,
		},
	});
}

/**
 * Asks the person in the browser to confirm. Only the Continue button's POST
 * mints a code, so a sign-in someone else started can't finish unnoticed.
 * `redirectScheme` stays allowed as a form target, as it was while the POST
 * answered with a redirect to the app.
 */
export function confirmationPage(input: {
	brand: DesktopPageBrand;
	email: string;
	token: string;
	redirectScheme: string;
}): Response {
	const app = escapeHtml(input.brand.appName);
	const initial = escapeHtml((firstCharacter(input.email) || "?").toUpperCase());
	return page({
		title: `Sign in to ${input.brand.appName}?`,
		body:
			`<h1>Sign in to ${unbroken(input.brand.appName)} on this computer?</h1>` +
			`<div class="account"><span class="label">Signed in as</span>` +
			`<div class="chip"><b aria-hidden="true">${initial}</b><span>${breakableEmail(input.email)}</span></div></div>` +
			`<p>Continue only if you just chose Continue with Google in ${app}. If you didn't, choose Cancel.</p>` +
			`<form method="post" action="/_emdash/api/auth/desktop/confirm">` +
			`<input type="hidden" name="token" value="${escapeHtml(input.token)}">` +
			`<div class="actions">` +
			`<button class="btn primary" type="submit" name="decision" value="continue">Continue</button>` +
			`<button class="btn" type="submit" name="decision" value="cancel">Cancel</button>` +
			`</div></form>` +
			`<p class="note">You'll be sent back to ${app}.</p>`,
		status: 200,
		brand: input.brand,
		formAction: `'self' ${input.redirectScheme}:`,
		referrerPolicy: "same-origin",
	});
}

/**
 * The answer to Continue: opens the app at `url` (its registered address
 * with the one-time code) by a meta refresh, with a link to try again, so the
 * tab doesn't stay on the confirmation with live buttons. The code is in the
 * page, so it sends no referrer anywhere.
 */
export function openingAppPage(input: { brand: DesktopPageBrand; url: string }): Response {
	const app = escapeHtml(input.brand.appName);
	const url = escapeHtml(input.url);
	return page({
		title: `Opening ${input.brand.appName}`,
		head: `<meta http-equiv="refresh" content="0;url=${url}">`,
		body:
			`<h1>Opening ${unbroken(input.brand.appName)}…</h1>` +
			`<p>If nothing happens, choose Open ${app}.</p>` +
			`<div class="actions"><a class="btn primary" href="${url}">Open ${app}</a></div>` +
			`<p class="close">You can close this tab.</p>`,
		status: 200,
		brand: input.brand,
		formAction: "'none'",
		referrerPolicy: "no-referrer",
	});
}

/** A heading and a sentence, for the confirmation's other outcomes. */
export function messagePage(input: {
	brand: DesktopPageBrand;
	title: string;
	message: string;
	status: number;
}): Response {
	return page({
		title: input.title,
		body:
			`<h1>${escapeHtml(input.title)}</h1><p>${escapeHtml(input.message)}</p>` +
			`<p class="close">You can close this tab.</p>`,
		status: input.status,
		brand: input.brand,
		formAction: "'none'",
		referrerPolicy: "same-origin",
	});
}
