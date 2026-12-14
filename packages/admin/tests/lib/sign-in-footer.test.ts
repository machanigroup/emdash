import { describe, expect, it } from "vitest";

import { isSafeHelpHref, signInBuildText } from "../../src/lib/sign-in-footer";

describe("signInBuildText", () => {
	it("shows the version and the commit", () => {
		expect(signInBuildText({ version: "1.7.0", commit: "a8ba3caa" })).toBe("1.7.0 (a8ba3caa)");
	});

	it.each(["dev", "unknown", ""])("leaves out a commit of %j", (commit) => {
		expect(signInBuildText({ version: "1.7.0", commit })).toBe("1.7.0");
	});

	it("falls back to dev without a version", () => {
		expect(signInBuildText({ version: " ", commit: "dev" })).toBe("dev");
	});
});

describe("isSafeHelpHref", () => {
	it.each([
		["mailto:it@example.com", true],
		["https://example.com/help", true],
		["http://example.com", false],
		["javascript:alert(1)", false],
		["mailto:", false],
		["/help", false],
		[undefined, false],
	])("%s -> %s", (href, expected) => {
		expect(isSafeHelpHref(href)).toBe(expected);
	});
});
