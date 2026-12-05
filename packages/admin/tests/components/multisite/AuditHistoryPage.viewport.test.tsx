import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { AuditHistoryPage } from "../../../src/components/multisite/AuditHistoryPage";
import type { AuditEntry } from "../../../src/lib/api/multisite-ops";
import { layoutOverflow } from "../../utils/layout";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchOrganizations: vi.fn(),
	fetchSwitcherSites: vi.fn(),
	fetchAuditHistory: vi.fn(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	fetchOrganizations: api.fetchOrganizations,
	fetchSwitcherSites: api.fetchSwitcherSites,
}));
vi.mock("../../../src/lib/api/multisite-ops.js", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/multisite-ops.js")),
	fetchAuditHistory: api.fetchAuditHistory,
}));

/** The six screens the admin is checked at: three phones, a tablet and two desktops. */
const SCREENS = [
	[375, 667],
	[390, 844],
	[430, 932],
	[768, 1024],
	[1280, 800],
	[1440, 900],
] as const;

const ACTIONS = ["publish", "update", "create", "unpublish", "delete"] as const;

const entries: AuditEntry[] = Array.from({ length: 50 }, (_, index) => ({
	key: `site-a:${index}`,
	siteId: "site-a",
	siteName: "Svasa Life Wellness and Ayurveda International",
	orgId: "org-1",
	orgName: "Machani Group Holdings",
	timestamp: new Date(Date.UTC(2026, 11, 5, 10, 59 - index)).toISOString(),
	action: ACTIONS[index % ACTIONS.length]!,
	collection: "posts",
	resourceId: `post-${index}`,
	resourceType: "content",
	title:
		index % 7 === 0
			? "Ayurvedic breakfast ideas for busy mornings with a title long enough to wrap twice"
			: `Old news ${index}`,
	userId: "u-1",
	userName: "Priya Venkataramana Subramanian",
}));

beforeEach(() => {
	vi.clearAllMocks();
	window.localStorage.clear();
	window.history.replaceState(null, "", "/");
	api.fetchOrganizations.mockResolvedValue({ items: [], canCreate: true, canMonitor: true });
	api.fetchSwitcherSites.mockResolvedValue([]);
	api.fetchAuditHistory.mockResolvedValue({ items: entries, nextCursor: "next" });
});

/** The page inside a frame shaped like the admin shell: a header and a scrolling main column. */
async function renderInShell(width: number, height: number) {
	await page.viewport(width, height);
	const screen = await render(
		<div className="flex h-svh flex-col overflow-hidden">
			<header className="h-14 shrink-0 border-b border-kumo-line" />
			<main data-testid="main" className="flex-1 overflow-y-auto bg-kumo-elevated p-6">
				<AuditHistoryPage />
			</main>
		</div>,
	);
	await vi.waitFor(() =>
		expect(
			screen
				.getByText("Priya Venkataramana Subramanian published “Old news 5”", { exact: true })
				.elements()
				.some((element) => element.checkVisibility()),
		).toBe(true),
	);
	return { screen, main: screen.getByTestId("main").element() };
}

describe("Audit history fits every screen", () => {
	it.each(SCREENS)("at %ix%i the window and the page never scroll", async (width, height) => {
		const { main } = await renderInShell(width, height);
		const scroller = document.scrollingElement!;
		expect(scroller.scrollHeight).toBe(scroller.clientHeight);
		expect(scroller.scrollWidth).toBe(scroller.clientWidth);
		expect(main.scrollHeight).toBeLessThanOrEqual(main.clientHeight + 1);
	});

	it.each(SCREENS.filter(([width]) => width < 768))(
		"at %ix%i lists changes as cards, with nothing scrolling sideways",
		async (width, height) => {
			const { screen, main } = await renderInShell(width, height);
			const table = main.querySelector("table")!;
			expect(table.getClientRects().length).toBe(0);
			await expect
				.element(screen.getByRole("button", { name: /Show the change to Old news 5/ }))
				.toBeVisible();
			expect(layoutOverflow(main).scrolling).toEqual([]);
			expect(layoutOverflow(main).outside).toEqual([]);
			const firstPage = main.querySelector('button[aria-label="First page"]')!;
			expect(firstPage.checkVisibility()).toBe(false);
		},
	);

	it.each(SCREENS.filter(([width]) => width >= 1280))(
		"at %ix%i keeps the table, its header fixed above the rows",
		async (width, height) => {
			const { screen } = await renderInShell(width, height);
			const header = screen.getByRole("columnheader", { name: "What happened" });
			await expect.element(header).toBeVisible();
			const rows = header.element().closest("table")!.parentElement!;
			expect(rows.scrollHeight).toBeGreaterThan(rows.clientHeight);
			const top = header.element().getBoundingClientRect().top;
			rows.scrollTop = rows.scrollHeight;
			await expect.poll(() => header.element().getBoundingClientRect().top).toBe(top);
		},
	);

	it("on a phone, filters open in a sheet and a change opens full screen", async () => {
		const { screen } = await renderInShell(390, 844);
		await userEvent.click(screen.getByRole("button", { name: "Filter" }));
		const sheet = screen.getByRole("dialog", { name: "Filter" });
		await expect.element(sheet).toBeVisible();
		await expect.element(sheet.getByRole("combobox", { name: "Organization" })).toBeVisible();
		await userEvent.click(sheet.getByRole("button", { name: "Done" }));
		await expect.element(sheet).not.toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: /Show the change to Old news 5/ }));
		const panel = screen.getByRole("dialog", { name: "Old news 5" });
		await expect.element(panel).toBeVisible();
		const box = panel.element().getBoundingClientRect();
		expect(box.left).toBe(0);
		expect(box.width).toBe(390);
		await expect
			.element(
				panel.getByText(
					"Priya Venkataramana Subramanian published “Old news 5” on Svasa Life Wellness and Ayurveda International",
				),
			)
			.toBeVisible();
	});
});
