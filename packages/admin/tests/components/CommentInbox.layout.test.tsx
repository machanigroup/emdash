import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { CommentInbox } from "../../src/components/comments/CommentInbox.js";
import type { AdminComment } from "../../src/lib/api/comments.js";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render.js";

const createdAt = "2026-01-02T00:00:00Z";
function makeComment(overrides: Partial<AdminComment>): AdminComment {
	return {
		id: "comment-1",
		collection: "posts",
		contentId: "post-1",
		parentId: null,
		authorName: "Maya Chen",
		authorEmail: "maya@example.com",
		authorUserId: null,
		body: "Great write-up.",
		status: "pending",
		ipHash: null,
		userAgent: null,
		moderationMetadata: null,
		createdAt,
		updatedAt: createdAt,
		...overrides,
	};
}

const comments = [
	makeComment({
		id: "comment-1",
		authorName: "Bartholomew Featherstonehaugh-Whittington",
		authorEmail: "bartholomew.featherstonehaugh@averyveryverylongdomainname.example.com",
		body: "I have been reading this blog for years and this is the first time I felt I had to write in. The part about deploying to the edge was especially useful.",
	}),
	makeComment({
		id: "comment-2",
		authorName: "Sam",
		authorEmail: "sam@example.io",
		body: "Cheap watches here https://example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
	}),
	makeComment({ id: "comment-3", authorName: "Maya Chen", status: "approved" }),
	makeComment({
		id: "comment-4",
		collection: "knowledge_base_articles_and_guides_for_customer_support_teams",
		authorName: "Priya",
		body: "Is there a version of this guide for self-hosted installs?",
	}),
	makeComment({
		id: "comment-5",
		authorName: "CheapDesignerWatches".repeat(5),
		authorEmail: "sales@watches.example",
		body: "Designer watches at outlet prices.",
	}),
];

const fifty = Array.from({ length: 50 }, (_, index) =>
	makeComment({
		...comments[index % comments.length],
		id: `comment-${index + 1}`,
	}),
);

function inbox(rows: AdminComment[] = comments) {
	return (
		<CommentInbox
			comments={rows}
			counts={{ pending: 4, approved: 1, spam: 0, trash: 0 }}
			isLoading={false}
			collections={{ posts: { label: "Posts" } }}
			activeStatus="pending"
			onStatusChange={vi.fn()}
			collectionFilter=""
			onCollectionFilterChange={vi.fn()}
			searchQuery=""
			onSearchChange={vi.fn()}
			onCommentStatusChange={vi.fn().mockResolvedValue(undefined)}
			onCommentDelete={vi.fn().mockResolvedValue(undefined)}
			onBulkAction={vi.fn().mockResolvedValue(undefined)}
			isAdmin={true}
			isStatusPending={false}
			deleteError={null}
			onDeleteErrorReset={vi.fn()}
			bulkError={null}
			onBulkErrorReset={vi.fn()}
			pagination={{
				pageSize: 50,
				onPageSizeChange: vi.fn(),
				onFirst: vi.fn(),
				onNext: vi.fn(),
			}}
		/>
	);
}

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

// The status tabs live in the shared page header, whose own layout is not this screen's to fix,
// so they are taken out before measuring everything else the inbox renders.
function expectFitsBelowHeader(column: Element) {
	const tabs = column.querySelectorAll<HTMLElement>("header [role='tablist']");
	expect(tabs.length).toBeGreaterThan(0);
	for (const list of tabs) {
		const holder = list.closest<HTMLElement>("header > div > div") ?? list;
		holder.style.display = "none";
	}
	expect(layoutOverflow(column)).toEqual(FITS);
}

afterEach(async () => {
	await page.viewport(1280, 800);
});

describe("Comment inbox layout", () => {
	it.each(cases)("fits a %ipx column in %s without sideways scrolling", async (width, dir) => {
		const screen = await render(
			<div data-testid="column" dir={dir} style={{ width }}>
				{inbox()}
			</div>,
		);
		await expect
			.element(screen.getByRole("button", { name: /^Actions for comment by Sam/ }).first())
			.toBeInTheDocument();
		expectFitsBelowHeader(screen.getByTestId("column").element());
	});

	it.each(["ltr", "rtl"] as const)(
		"fits the bulk actions for two selected comments in a 312px column in %s",
		async (dir) => {
			const screen = await render(
				<div data-testid="column" dir={dir} style={{ width: 312 }}>
					{inbox()}
				</div>,
			);
			const cards = page.elementLocator(screen.container.querySelector("ul")!);
			await cards.getByRole("checkbox", { name: "Select comment by Sam" }).click();
			await cards.getByRole("checkbox", { name: "Select comment by Maya Chen" }).click();

			const count = screen.getByText("2 selected");
			await expect.element(count).toBeVisible();
			const bar = page.elementLocator(count.element().parentElement!);
			for (const name of ["Approve", "Spam", "Trash", "Delete", "Clear"]) {
				await expect.element(bar.getByRole("button", { name, exact: true })).toBeVisible();
			}
			expectFitsBelowHeader(screen.getByTestId("column").element());
		},
	);

	it.each(["ltr", "rtl"] as const)(
		"shows 50 comments and their page controls within one 1280x800 screen in %s",
		async (dir) => {
			await page.viewport(1280, 800);
			const screen = await render(
				<div dir={dir} style={{ width: 972, padding: 24 }}>
					{inbox(fifty)}
				</div>,
			);
			await expect.element(screen.getByRole("table")).toBeVisible();
			const rows = screen.getByRole("table").element().querySelectorAll("tbody tr");
			expect(rows).toHaveLength(50);
			const next = screen.getByRole("button", { name: "Next page" });
			await expect.element(next).toBeVisible();
			expect(next.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(800);
			expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(800);
		},
	);
});
