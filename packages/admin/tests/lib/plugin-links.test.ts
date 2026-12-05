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

describe("plugin page queries and admin screens", () => {
	it("opens a plugin page with its query", () => {
		expect(
			resolvePluginLinkTarget("webhook-notifier", {
				kind: "plugin-page",
				path: "/deliveries",
				query: { endpoint: "01K5 EP", status: "failed" },
			}),
		).toBe("/_emdash/admin/plugins/webhook-notifier/deliveries?endpoint=01K5+EP&status=failed");
	});

	it("opens an admin screen the user can open, and hides one they can't", () => {
		const target = {
			kind: "admin",
			path: "/organizations/audit",
			query: { action: "publish" },
		} as const;
		expect(resolvePluginLinkTarget("audit-log", target)).toBe(
			"/_emdash/admin/organizations/audit?action=publish",
		);
		expect(
			resolvePluginLinkTarget("audit-log", target, { canOpenAdminPath: () => false }),
		).toBeNull();
		expect(
			resolvePluginLinkTarget("audit-log", { kind: "admin", path: "//evil.example" }),
		).toBeNull();
	});
});
