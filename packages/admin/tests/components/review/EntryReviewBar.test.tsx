import { Toasty } from "@cloudflare/kumo";
import { describe, expect, it, vi, beforeEach } from "vitest";

import {
	EntryReviewBar,
	reviewBlocksPublishing,
} from "../../../src/components/review/EntryReviewBar";
import type { EntryReview } from "../../../src/lib/api/review";
import { render } from "../../utils/render.tsx";

const submitForReview = vi.fn<(...args: unknown[]) => Promise<EntryReview>>();
const approveEntry = vi.fn<(...args: unknown[]) => Promise<EntryReview>>();

vi.mock("../../../src/lib/api/review.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../../src/lib/api/review.js")>();
	return {
		...actual,
		submitForReview: (...args: unknown[]) => submitForReview(...args),
		approveEntry: (...args: unknown[]) => approveEntry(...args),
	};
});

const entry = { collection: "posts", id: "entry-1" };

function review(overrides: Partial<EntryReview> = {}): EntryReview {
	return {
		required: 2,
		status: "draft",
		submittedBy: null,
		submittedAt: null,
		threadId: null,
		approvals: [],
		staleApprovals: 0,
		can: { submit: false, approve: false, requestChanges: false },
		approveBlockedBy: null,
		...overrides,
	};
}

describe("EntryReviewBar", () => {
	beforeEach(() => {
		submitForReview.mockReset();
		approveEntry.mockReset();
	});

	it("renders nothing while the site requires no approvals", async () => {
		const screen = await render(
			<EntryReviewBar
				entry={entry}
				review={review({
					required: 0,
					can: { submit: true, approve: false, requestChanges: false },
				})}
			/>,
			{ wrapper: Toasty },
		);
		expect(screen.container.querySelector("[data-emdash-review-bar]")).toBeNull();
	});

	it("lets the writer submit a draft for review", async () => {
		submitForReview.mockResolvedValue(review({ status: "in_review" }));
		const screen = await render(
			<EntryReviewBar
				entry={entry}
				review={review({ can: { submit: true, approve: false, requestChanges: false } })}
			/>,
			{ wrapper: Toasty },
		);
		await expect.element(screen.getByText("Draft")).toBeInTheDocument();
		await expect
			.element(screen.getByText("Publishing needs 2 approvals. Submit the entry when it's ready."))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Submit for review" }).click();
		await vi.waitFor(() => expect(submitForReview).toHaveBeenCalledWith(entry));
	});

	it("shows who has approved so far and lets another reviewer approve", async () => {
		approveEntry.mockResolvedValue(review({ status: "approved" }));
		const screen = await render(
			<EntryReviewBar
				entry={entry}
				rev="rev-1"
				review={review({
					status: "in_review",
					approvals: [
						{
							approver: { id: "user-asha", name: "Asha", avatarUrl: null },
							approvedAt: "2026-12-04T10:00:00.000Z",
						},
					],
					can: { submit: false, approve: true, requestChanges: true },
				})}
			/>,
			{ wrapper: Toasty },
		);
		await expect.element(screen.getByText("In review")).toBeInTheDocument();
		await expect.element(screen.getByText("1 of 2 approvals")).toBeInTheDocument();
		await expect.element(screen.getByText("Approved by Asha")).toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Request changes" }))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Approve" }).click();
		await vi.waitFor(() => expect(approveEntry).toHaveBeenCalledWith(entry, "rev-1"));
	});

	it("explains why the author can't approve their own work", async () => {
		const screen = await render(
			<EntryReviewBar
				entry={entry}
				review={review({ status: "in_review", approveBlockedBy: "self_approval" })}
			/>,
			{ wrapper: Toasty },
		);
		await expect
			.element(screen.getByText("You can't approve your own work on this site."))
			.toBeInTheDocument();
		expect(screen.container.querySelector("button")).toBeNull();
	});

	it("says when an edit reset the approvals", async () => {
		const screen = await render(
			<EntryReviewBar entry={entry} review={review({ status: "in_review", staleApprovals: 2 })} />,
			{ wrapper: Toasty },
		);
		await expect
			.element(screen.getByText("The draft changed after 2 approvals, so they no longer count."))
			.toBeInTheDocument();
	});
});

describe("reviewBlocksPublishing", () => {
	it("blocks publishing until the draft is approved", () => {
		expect(reviewBlocksPublishing(undefined)).toBe(false);
		expect(reviewBlocksPublishing(review({ required: 0 }))).toBe(false);
		expect(reviewBlocksPublishing(review({ status: "in_review" }))).toBe(true);
		expect(reviewBlocksPublishing(review({ status: "changes_requested" }))).toBe(true);
		expect(reviewBlocksPublishing(review({ status: "approved" }))).toBe(false);
	});
});
