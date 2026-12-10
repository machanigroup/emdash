import { describe, expect, it } from "vitest";

import {
	confirmationPage,
	desktopPageBrand,
	messagePage,
	openingAppPage,
	type DesktopPageBrand,
} from "../../../src/auth/desktop-handoff-page.js";

const BRAND: DesktopPageBrand = { appName: "Machani CMS", accentColor: null, logo: null };
const HOSTILE = '<script>alert("x")</script>&\'';
const ESCAPED = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#x27;";
const LOGO = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";

function confirmation(overrides: Partial<Parameters<typeof confirmationPage>[0]> = {}): Response {
	return confirmationPage({
		brand: BRAND,
		email: "editor@example.com",
		token: "t0ken",
		redirectScheme: "machanigroup-cms",
		...overrides,
	});
}

function csp(res: Response): string[] {
	return (res.headers.get("Content-Security-Policy") ?? "").split(";").map((part) => part.trim());
}

function expectLockedDown(res: Response): void {
	expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
	expect(res.headers.get("X-Frame-Options")).toBe("DENY");
	expect(res.headers.get("Cache-Control")).toBe("no-store");
	const policy = csp(res);
	expect(policy).toContain("default-src 'none'");
	expect(policy).toContain("style-src 'unsafe-inline'");
	expect(policy).toContain("frame-ancestors 'none'");
	expect(policy).toContain("base-uri 'none'");
	expect(policy.some((part) => part.startsWith("script-src"))).toBe(false);
}

describe("the desktop sign-in pages", () => {
	// Browsers send `Origin: null` on a same-origin form POST when the page's referrer policy is
	// no-referrer, and /desktop/confirm refuses a POST without the site's Origin (isSameOriginFormPost).
	it("lets the confirmation's form send its Origin to the same site", () => {
		expect(confirmation().headers.get("Referrer-Policy")).toBe("same-origin");
	});

	it("posts the confirmation to its own site only, and is never framed or cached", async () => {
		const res = confirmation();
		const html = await res.text();
		expect(html).toContain('<form method="post" action="/_emdash/api/auth/desktop/confirm">');
		expect(csp(res)).toContain("form-action 'self' machanigroup-cms:");
		expectLockedDown(res);
	});

	it("keeps the confirmation's form fields: the token, and Continue or Cancel as the decision", async () => {
		const html = await confirmation().text();
		expect(html).toContain('<input type="hidden" name="token" value="t0ken">');
		expect(html).toMatch(
			/<button[^>]* type="submit" name="decision" value="continue">Continue<\/button>/,
		);
		expect(html).toMatch(
			/<button[^>]* type="submit" name="decision" value="cancel">Cancel<\/button>/,
		);
		expect(html.match(/<form /g)).toHaveLength(1);
	});

	it("names the app and the account", async () => {
		const html = await confirmation().text();
		expect(html).toContain("<h1>Sign in to Machani&nbsp;CMS on this computer?</h1>");
		expect(html).toContain("Signed in as");
		expect(html).toContain("<span>editor@<wbr>example<wbr>.com</span>");
		expect(html).toContain("You'll be sent back to Machani CMS.");
		expect(html.match(/<h1>/g)).toHaveLength(1);
	});

	it("has no scripts, and loads nothing from anywhere", async () => {
		for (const res of [
			confirmation(),
			openingAppPage({ brand: BRAND, url: "machanigroup-cms://auth?code=c&state=s" }),
			messagePage({
				brand: BRAND,
				title: "Sign-in cancelled",
				message: "Nothing was sent.",
				status: 200,
			}),
		]) {
			const html = await res.text();
			expect(html).not.toMatch(/<script|\son[a-z]+=|<link|<iframe|url\(/i);
			expect(html).not.toMatch(/(src|href)="https?:/);
		}
	});

	it("escapes the app name, the email and the token", async () => {
		const html = await confirmation({
			brand: { ...BRAND, appName: HOSTILE },
			email: HOSTILE,
			token: '"><b>',
		}).text();
		expect(html).not.toContain("<script>");
		expect(html).toContain(`<h1>Sign in to ${ESCAPED} on this computer?</h1>`);
		expect(html).toContain(
			"<span>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#x27;</span>",
		);
		expect(html).toContain('value="&quot;&gt;&lt;b&gt;"');
		expect(html).toContain(`<title>Sign in to ${ESCAPED}?</title>`);
	});

	it("sends no referrer to other sites from an outcome page either", () => {
		const res = messagePage({ brand: BRAND, title: "Done", message: "All set.", status: 200 });
		expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
	});

	it("shows an outcome with its status, no form target, and the close hint", async () => {
		const res = messagePage({ brand: BRAND, title: HOSTILE, message: HOSTILE, status: 400 });
		expect(res.status).toBe(400);
		expectLockedDown(res);
		expect(csp(res)).toContain("form-action 'none'");
		const html = await res.text();
		expect(html).not.toContain("<script>");
		expect(html).toContain(`<h1>${ESCAPED}</h1><p>${ESCAPED}</p>`);
		expect(html).toContain("You can close this tab.");
		expect(html).not.toContain("<form");
	});
});

describe("the page that answers Continue", () => {
	const url = "machanigroup-cms://auth?code=abc_123&state=st-1";

	it("opens the app by a meta refresh, with a link to the same address", async () => {
		const res = openingAppPage({ brand: BRAND, url });
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain(
			'<meta http-equiv="refresh" content="0;url=machanigroup-cms://auth?code=abc_123&amp;state=st-1">',
		);
		expect(html).toContain(
			'<a class="btn primary" href="machanigroup-cms://auth?code=abc_123&amp;state=st-1">Open Machani CMS</a>',
		);
		expect(html).toContain("<h1>Opening Machani&nbsp;CMS…</h1>");
		expect(html).toContain("You can close this tab.");
		expect(html).not.toContain("<form");
	});

	it("carries the code, so it sends no referrer anywhere and allows no form", () => {
		const res = openingAppPage({ brand: BRAND, url });
		expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
		expectLockedDown(res);
		expect(csp(res)).toContain("form-action 'none'");
	});

	it("escapes the address and the app name", async () => {
		const html = await openingAppPage({
			brand: { ...BRAND, appName: HOSTILE },
			url: 'x-app://auth?code="><script>',
		}).text();
		expect(html).not.toContain("<script>");
		expect(html).toContain('content="0;url=x-app://auth?code=&quot;&gt;&lt;script&gt;"');
	});
});

describe("the pages' branding", () => {
	it("uses the app name, a valid accent colour and a data URI logo from the config", () => {
		expect(
			desktopPageBrand({
				desktopSignIn: { redirects: [], appName: " Machani CMS " },
				admin: { accentColor: "#115b78", logo: LOGO },
			}),
		).toEqual({ appName: "Machani CMS", accentColor: "#115b78", logo: LOGO });
	});

	it("drops an accent that isn't a hex colour, and a logo the page would have to fetch", () => {
		const brand = desktopPageBrand({
			admin: { accentColor: "red;}body{display:none", logo: "/brand/logo.svg" },
		});
		expect(brand.accentColor).toBeNull();
		expect(brand.logo).toBeNull();
		expect(desktopPageBrand({ admin: { logo: "https://cdn.example/logo.svg" } }).logo).toBeNull();
		expect(
			desktopPageBrand({ admin: { logo: 'data:image/svg+xml,<svg onload="x">' } }).logo,
		).toBeNull();
		expect(
			desktopPageBrand({ admin: { logo: `data:image/png;base64,${"A".repeat(70_000)}` } }).logo,
		).toBeNull();
		expect(desktopPageBrand(undefined).appName.length).toBeGreaterThan(0);
	});

	it("colours the primary button with the accent, with readable text on it", async () => {
		const dark = await confirmation({ brand: { ...BRAND, accentColor: "#115b78" } }).text();
		expect(dark).toContain("--primary:#115b78;--on-primary:#ffffff");
		const light = await confirmation({ brand: { ...BRAND, accentColor: "#fde047" } }).text();
		expect(light).toContain("--primary:#fde047;--on-primary:#111827");
	});

	it("shows a monogram without a logo, and allows data images only with one", async () => {
		const plain = confirmation();
		expect(await plain.text()).toContain('<span class="mark" aria-hidden="true">MC</span>');
		expect(csp(plain).some((part) => part.startsWith("img-src"))).toBe(false);

		const branded = confirmation({ brand: { ...BRAND, logo: LOGO } });
		expect(await branded.text()).toContain(`<img class="logo" src="${LOGO}" alt="">`);
		expect(csp(branded)).toContain("img-src data:");
	});
});
