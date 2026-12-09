/**
 * The small pages the browser shows during a desktop sign-in: the
 * confirmation before a code is minted, and its outcomes. Plain HTML with no
 * scripts, never framed or cached.
 */

import { escapeHtml } from "../api/escape.js";

const STYLE =
	"body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem}" +
	"h1{font-size:1.25rem}form{display:flex;gap:.75rem;margin-top:1.5rem}" +
	"button{font:inherit;padding:.5rem 1rem;border-radius:.375rem;border:1px solid #888;background:none;cursor:pointer}" +
	"button[value=continue]{background:#111;color:#fff;border-color:#111}";

function page(title: string, body: string, status: number, formAction: string): Response {
	const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
	return new Response(html, {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
			"X-Frame-Options": "DENY",
			// Not "no-referrer": the confirmation's form posts to /desktop/confirm, which requires the form's
			// Origin header, and under no-referrer browsers send `Origin: null` even to the same origin, so
			// Continue was refused with CSRF_REJECTED. "same-origin" keeps the Origin on that POST and still
			// sends no referrer to any other site (the same reason as the OAuth consent page).
			"Referrer-Policy": "same-origin",
		},
	});
}

/**
 * Asks the person in the browser to confirm. Only the Continue button's POST
 * mints a code, so a sign-in someone else started can't finish unnoticed.
 * `redirectScheme` is allowed as a form target because the POST answers with
 * a redirect to the app.
 */
export function confirmationPage(input: {
	appName: string;
	email: string;
	token: string;
	redirectScheme: string;
}): Response {
	const app = escapeHtml(input.appName);
	const email = escapeHtml(input.email);
	return page(
		`Sign in to ${input.appName}?`,
		`<h1>Sign in to ${app} on this computer as ${email}?</h1>` +
			`<p>Continue only if you just chose Continue with Google in ${app}. If you didn't, choose Cancel.</p>` +
			`<form method="post" action="/_emdash/api/auth/desktop/confirm">` +
			`<input type="hidden" name="token" value="${escapeHtml(input.token)}">` +
			`<button type="submit" name="decision" value="continue">Continue</button>` +
			`<button type="submit" name="decision" value="cancel">Cancel</button>` +
			`</form>`,
		200,
		`'self' ${input.redirectScheme}:`,
	);
}

/** A page with a heading and a sentence, for the confirmation's outcomes. */
export function messagePage(title: string, message: string, status: number): Response {
	return page(
		title,
		`<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`,
		status,
		"'none'",
	);
}
