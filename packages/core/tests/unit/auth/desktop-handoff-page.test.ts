import { describe, expect, it } from "vitest";

import { confirmationPage, messagePage } from "../../../src/auth/desktop-handoff-page.js";

describe("the desktop sign-in pages", () => {
	// Browsers send `Origin: null` on a same-origin form POST when the page's referrer policy is
	// no-referrer, and /desktop/confirm refuses a POST without the site's Origin (isSameOriginFormPost).
	it("lets the confirmation's form send its Origin to the same site", () => {
		const res = confirmationPage({
			appName: "Machani CMS",
			email: "editor@example.com",
			token: "t0ken",
			redirectScheme: "machanigroup-cms",
		});
		expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
	});

	it("posts the confirmation to its own site only, and is never framed or cached", async () => {
		const res = confirmationPage({
			appName: "Machani CMS",
			email: "editor@example.com",
			token: "t0ken",
			redirectScheme: "machanigroup-cms",
		});
		const html = await res.text();
		expect(html).toContain('<form method="post" action="/_emdash/api/auth/desktop/confirm">');
		expect(res.headers.get("Content-Security-Policy")).toContain(
			"form-action 'self' machanigroup-cms:",
		);
		expect(res.headers.get("X-Frame-Options")).toBe("DENY");
		expect(res.headers.get("Cache-Control")).toBe("no-store");
	});

	it("sends no referrer to other sites from an outcome page either", () => {
		expect(messagePage("Done", "You can close this tab.", 200).headers.get("Referrer-Policy")).toBe(
			"same-origin",
		);
	});
});
