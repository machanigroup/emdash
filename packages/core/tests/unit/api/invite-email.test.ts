import { describe, expect, it } from "vitest";

import {
	composeInviteEmail,
	inviteEmailBrand,
	renderInviteEmail,
} from "../../../src/api/invite-email.js";

const brand = {
	name: "Machani Group",
	logoUrl: "https://cms.example.com/_brand/logo.png",
	accentColor: "#115b78",
	homeUrl: "https://cms.example.com/_emdash/admin",
};

function compose(
	overrides: { inviterName?: string; organizationName?: string; companies?: string[] } = {},
) {
	return composeInviteEmail({
		to: "new@example.com",
		url: "https://cms.example.com/_emdash/admin/invite/accept?token=abc&x=1",
		locale: "en",
		brand,
		companies: (overrides.companies ?? ["Tresa Motors"]).map((name) => ({ name, logoUrl: null })),
		values: {
			organizationName: overrides.organizationName ?? "Acme",
			inviterName: overrides.inviterName ?? "Priya",
			role: 30,
			provider: "Google",
			kind: "invite",
			expiresAt: "2026-12-10T12:00:00.000Z",
		},
	});
}

describe("invitation email", () => {
	it("escapes every name it writes into the HTML", async () => {
		const message = await compose({
			inviterName: '<script>alert("x")</script>',
			organizationName: "Tom & Jerry's <b>",
			companies: ['<img src=x onerror="alert(1)">'],
		});

		expect(message.html).not.toContain("<script>");
		expect(message.html).not.toContain("<b>");
		expect(message.html).not.toContain("<img src=x");
		expect(message.html).toContain("&#60;script&#62;alert(&#34;x&#34;)&#60;/script&#62;");
		expect(message.html).toContain("Tom &#38; Jerry&#39;s &#60;b&#62;");
		expect(message.html).toContain(
			'href="https://cms.example.com/_emdash/admin/invite/accept?token=abc&#38;x=1"',
		);
		expect(message.text).toContain('<script>alert("x")</script> invited you');
	});

	it("names the role, the companies, how to sign in, and the expiry, in HTML and plain text", async () => {
		const message = await compose({ companies: ["Tresa Motors", "Xarpie Labs"] });

		expect(message.subject).toBe("Priya invited you to Acme");
		for (const part of [message.html!, message.text]) {
			expect(part).toContain("Author");
			expect(part).toContain("Tresa Motors");
			expect(part).toContain("Xarpie Labs");
			expect(part).toContain("Accept invitation");
			expect(part).toContain("expires on December 10, 2026");
		}
		expect(message.text).toContain("Sign in with Google using new@example.com.");
		expect(message.text).toContain(
			"Accept invitation: https://cms.example.com/_emdash/admin/invite/accept?token=abc&x=1",
		);
		expect(message.html).toContain('src="https://cms.example.com/_brand/logo.png"');
		expect(message.html).toContain("#115b78");
	});

	it("refuses a link that isn't http or https", () => {
		expect(() =>
			renderInviteEmail({
				to: "a@example.com",
				url: "javascript:alert(1)",
				locale: "en",
				brand,
				companies: [],
				strings: {
					subject: "s",
					preheader: "p",
					heading: "h",
					intro: "i",
					roleLabel: "r",
					role: "Author",
					companiesLabel: "c",
					buttonLabel: "b",
					signIn: "s",
					expiry: "",
					linkFallback: "l",
					footer: "f",
				},
			}),
		).toThrow();
	});

	it("uses an absolute PNG logo, and leaves out an SVG that Gmail wouldn't show", () => {
		expect(
			inviteEmailBrand(
				{ admin: { logo: "/_brand/logo.svg", siteName: "Machani Group" } },
				"https://cms.example.com",
				"EmDash",
			),
		).toMatchObject({ name: "Machani Group", logoUrl: null });
		expect(
			inviteEmailBrand(
				{ admin: { logo: "/_brand/logo.svg", emailLogo: "/_brand/logo-email.png" } },
				"https://cms.example.com",
				"EmDash",
			),
		).toMatchObject({ name: "EmDash", logoUrl: "https://cms.example.com/_brand/logo-email.png" });
	});
});
