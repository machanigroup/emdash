import { describe, expect, it } from "vitest";

import { isHelpContactHref } from "../../../src/config/help-contact.js";
import { validateConfigShape } from "../../../src/config/options-schema.js";

describe("admin.helpContact and admin.copyright", () => {
	it("accepts a label with no address, so the contact shows as plain text", () => {
		expect(() =>
			validateConfigShape({ admin: { helpContact: { label: "Contact Machani Group IT" } } }),
		).not.toThrow();
	});

	it.each(["mailto:it@example.com", "https://example.com/help"])(
		"accepts %s as the address",
		(href) => {
			expect(() =>
				validateConfigShape({ admin: { helpContact: { label: "Contact IT", href } } }),
			).not.toThrow();
		},
	);

	it.each([
		"javascript:alert(1)",
		"http://example.com/help",
		"mailto:",
		"/help",
		"data:text/html,hi",
		"example.com",
	])("rejects %s as the address", (href) => {
		expect(() =>
			validateConfigShape({ admin: { helpContact: { label: "Contact IT", href } } }),
		).toThrow(/mailto:.*https:/);
	});

	it("rejects an empty label", () => {
		expect(() => validateConfigShape({ admin: { helpContact: { label: "  " } } })).toThrow(
			/admin\.helpContact\.label/,
		);
	});

	it("accepts a copyright holder and rejects an empty one", () => {
		expect(() => validateConfigShape({ admin: { copyright: "Machani Group" } })).not.toThrow();
		expect(() => validateConfigShape({ admin: { copyright: "" } })).toThrow(/admin\.copyright/);
	});

	it("only links to mailto: addresses with a recipient and to https: pages", () => {
		expect(isHelpContactHref("mailto:it@example.com")).toBe(true);
		expect(isHelpContactHref("https://example.com")).toBe(true);
		expect(isHelpContactHref("mailto:nobody")).toBe(false);
		expect(isHelpContactHref("ftp://example.com")).toBe(false);
		expect(isHelpContactHref("not a url")).toBe(false);
	});
});
