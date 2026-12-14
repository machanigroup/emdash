import { describe, expect, it } from "vitest";

import { buildCommit } from "../../../src/astro/integration/build-commit.js";

describe("buildCommit", () => {
	it("uses EMDASH_BUILD_COMMIT first, shortened to 8 characters", () => {
		expect(
			buildCommit(
				{ EMDASH_BUILD_COMMIT: "A8BA3CAA1234567890", WORKERS_CI_COMMIT_SHA: "1111111111" },
				"emdash1",
			),
		).toBe("a8ba3caa");
	});

	it("falls back to the commit Workers Builds is building", () => {
		expect(buildCommit({ WORKERS_CI_COMMIT_SHA: "0123456789abcdef" }, "emdash1")).toBe("01234567");
	});

	it("falls back to EmDash's own commit", () => {
		expect(buildCommit({}, "abc1234")).toBe("abc1234");
	});

	it.each(["main", "a8ba3ca; rm -rf /", "secret-token-value", "abc", ""])(
		"ignores %j, which is not a commit hash",
		(value) => {
			expect(buildCommit({ EMDASH_BUILD_COMMIT: value }, "abc1234")).toBe("abc1234");
		},
	);
});
