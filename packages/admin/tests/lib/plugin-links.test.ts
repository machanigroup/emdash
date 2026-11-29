import { describe, expect, it } from "vitest";

import { resolvePluginLinkTarget } from "../../src/lib/plugin-links";

describe("resolvePluginLinkTarget", () => {
	it("opens a saved version of an entry", () => {
		expect(
			resolvePluginLinkTarget("audit-log", {
				kind: "content",
				collection: "posts",
				id: "post_1",
				locale: "fr",
				revision: "rev_1",
			}),
		).toBe("/_emdash/admin/content/posts/post_1?locale=fr&revision=rev_1");
	});

	it("asks to roll back to a saved version", () => {
		expect(
			resolvePluginLinkTarget("audit-log", {
				kind: "content",
				collection: "posts",
				id: "post_1",
				revision: "rev_1",
				rollback: true,
			}),
		).toBe("/_emdash/admin/content/posts/post_1?revision=rev_1&rollback=1");
	});

	it("opens the editor when no version is named", () => {
		expect(
			resolvePluginLinkTarget("audit-log", { kind: "content", collection: "posts", id: "post_1" }),
		).toBe("/_emdash/admin/content/posts/post_1");
	});
});
