import { Role } from "@emdash-cms/auth";
import { describe, expect, it } from "vitest";

import { buildReviewEmail } from "../../../src/review/notifications.js";
import { DEFAULT_REVIEW_SETTINGS, normalizeReviewSettings } from "../../../src/review/settings.js";

describe("normalizeReviewSettings", () => {
	it("defaults to reviews off, editors and admins approving, and no self-approval", () => {
		expect(normalizeReviewSettings(null)).toEqual(DEFAULT_REVIEW_SETTINGS);
		expect(DEFAULT_REVIEW_SETTINGS).toEqual({
			requiredApprovals: 0,
			approverRoles: [Role.EDITOR, Role.ADMIN],
			collectionReviewers: {},
			allowSelfApproval: false,
		});
	});

	it("clamps approvals to 0–5 and drops unknown roles and bad collection keys", () => {
		expect(
			normalizeReviewSettings({
				requiredApprovals: 9,
				approverRoles: [50, 40, 40, 7],
				collectionReviewers: { posts: ["a", "a", ""], "Bad Key": ["b"], pages: [] },
				allowSelfApproval: "yes",
			}),
		).toEqual({
			requiredApprovals: 5,
			approverRoles: [40, 50],
			collectionReviewers: { posts: ["a"] },
			allowSelfApproval: false,
		});
		expect(normalizeReviewSettings({ requiredApprovals: -1 }).requiredApprovals).toBe(0);
	});
});

describe("buildReviewEmail", () => {
	it("escapes the reason and keeps the subject on one line", () => {
		const message = buildReviewEmail({
			to: "writer@example.com",
			kind: "review_changes_requested",
			actorName: "Asha",
			entryTitle: "Line one\nLine two",
			link: "https://example.com/_emdash/admin/content/post/1?thread=t",
			reason: "<b>Cite</b> the source",
		});
		expect(message.subject).toBe('Changes requested on "Line one Line two"');
		expect(message.html).toContain("&lt;b&gt;Cite&lt;/b&gt; the source");
		expect(message.text).toContain("Open the entry: https://example.com/");
	});

	it("shows approval progress", () => {
		const message = buildReviewEmail({
			to: "writer@example.com",
			kind: "review_approved",
			actorName: "Bilal",
			entryTitle: "News",
			link: "https://example.com/x",
			approvals: 1,
			required: 2,
		});
		expect(message.subject).toBe('"News" was approved (1 of 2 approvals)');
	});
});
