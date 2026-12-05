import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import type { AdminManifest } from "../../src/lib/api";
import type { DashboardStats } from "../../src/lib/api/dashboard";
import { PluginAdminProvider } from "../../src/lib/plugin-context";
import { render } from "../utils/render.js";

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, params: _params, search: _search, ...props }: any) => (
			<a href={String(to ?? "")} {...props}>
				{children}
			</a>
		),
	};
});

const mockFetchDashboardStats = vi.fn<() => Promise<DashboardStats>>();

vi.mock("../../src/lib/api/dashboard", async () => ({
	...(await vi.importActual("../../src/lib/api/dashboard")),
	fetchDashboardStats: () => mockFetchDashboardStats(),
}));

vi.mock("../../src/lib/api/current-user", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../src/lib/api/current-user")>()),
	useCurrentUser: () => ({ data: { role: 50 } }),
}));

const { Dashboard, dashboardPages, MAX_CARDS_PER_COLUMN, placeCards } =
	await import("../../src/components/Dashboard");

const manifest: AdminManifest = {
	version: "1.0.0",
	hash: "test",
	authMode: "passkey",
	collections: {
		case_studies: {
			label: "Customer Success Stories, Case Studies & Partner Spotlights (2015–2025)",
			labelSingular: "Customer Success Story",
			supports: [],
			hasSeo: false,
			fields: {},
		},
	},
	plugins: {},
};

const longTitle =
	"How We Migrated 1,284 WordPress Sites to EmDash Without Losing a Single Comment, Redirect, or Custom Field";

describe("Dashboard layout", () => {
	it("keeps long titles, collection names and scheduling notices inside a phone-width screen", async () => {
		await page.viewport(375, 800);
		mockFetchDashboardStats.mockResolvedValue({
			collections: [
				{
					slug: "case_studies",
					label: "Customer Success Stories, Case Studies & Partner Spotlights (2015–2025)",
					total: 1,
					published: 1,
					draft: 0,
					scheduled: 0,
				},
			],
			mediaCount: 18_432,
			userCount: 1,
			recentItems: [
				{
					id: "1",
					collection: "case_studies",
					collectionLabel: "Customer Success Stories & Case Studies",
					title: longTitle,
					slug: "migrated",
					status: "published",
					updatedAt: new Date().toISOString(),
					authorId: null,
				},
			],
			policyRejectedScheduled: 1,
			policyRejections: [
				{
					collection: "case_studies",
					id: "01JD3K8Q9X7V2M4N6P8R0T2W00",
					reason:
						"This entry needs sign-off from a second editor in the Legal & Compliance group before it can be published.",
					rejectedAt: new Date().toISOString(),
					_rev: "rev",
				},
			],
		});

		const screen = await render(
			<div style={{ width: 375, padding: 24, boxSizing: "border-box" }}>
				<Dashboard manifest={manifest} />
			</div>,
		);

		await expect.element(screen.getByText(longTitle)).toBeInTheDocument();
		await expect.element(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
		const container = screen.container.firstElementChild as HTMLElement;
		const limit = container.getBoundingClientRect().right;
		const overflowing = [...container.querySelectorAll("*")].filter(
			(element) => element.getBoundingClientRect().right > limit + 0.5,
		);
		expect(overflowing.map((element) => element.outerHTML.slice(0, 80))).toEqual([]);
	});

	it("spreads widgets over balanced columns, keeping Content above plugin widgets", async () => {
		mockFetchDashboardStats.mockResolvedValue({
			collections: [
				{
					slug: "case_studies",
					label: "Case studies",
					total: 1,
					published: 1,
					draft: 0,
					scheduled: 0,
				},
			],
			mediaCount: 1,
			userCount: 1,
			recentItems: [],
		});
		const withWidgets: AdminManifest = {
			...manifest,
			plugins: {
				forms: {
					enabled: true,
					dashboardWidgets: [
						{ id: "submissions", title: "Submissions", size: "half" },
						{ id: "status", title: "Status", size: "third" },
					],
				},
			},
		};
		const card = (name: string) =>
			screen.getByRole("heading", { name }).element().parentElement!.parentElement!;
		const top = (name: string) => card(name).getBoundingClientRect().top;

		await page.viewport(1440, 900);
		// The admin shell gives the dashboard the screen's height.
		const screen = await render(
			<div style={{ height: "100vh" }}>
				<PluginAdminProvider
					pluginAdmins={{ forms: { widgets: { submissions: () => null, status: () => null } } }}
				>
					<Dashboard manifest={withWidgets} />
				</PluginAdminProvider>
			</div>,
		);
		await expect
			.element(screen.getByRole("heading", { name: "Needs attention" }))
			.toBeInTheDocument();

		const columns = () =>
			screen.getByTestId("dashboard-grid").element().getAttribute("data-columns");
		const lefts = () =>
			new Set(
				Array.from(
					screen.getByTestId("dashboard-grid").element().querySelectorAll("h2"),
					(heading) => Math.round(heading.getBoundingClientRect().left),
				),
			).size;
		await expect.poll(columns).toBe("3");
		expect(lefts()).toBe(3);
		// Twelve cards don't fit at their minimum height: the last ones wait on the More page.
		const grid = () => screen.getByTestId("dashboard-grid").element();
		expect(Number(grid().getAttribute("data-pages"))).toBeGreaterThan(1);
		for (const cell of grid().querySelectorAll("[data-dashboard-card]")) {
			expect(cell.getBoundingClientRect().height).toBeGreaterThanOrEqual(176);
		}
		expect(grid().querySelectorAll(":scope > div").length).toBe(3);
		for (const column of grid().querySelectorAll(":scope > div")) {
			expect(column.children.length).toBeLessThanOrEqual(MAX_CARDS_PER_COLUMN);
		}
		await screen.getByRole("tab", { name: /^More/ }).click();
		await expect.element(screen.getByRole("heading", { name: "Submissions" })).toBeInTheDocument();

		await page.viewport(600, 900);
		await expect.poll(columns).toBe("2");
		expect(lefts()).toBe(2);

		await page.viewport(400, 900);
		await expect.poll(columns).toBe("1");
		expect(lefts()).toBe(1);
		// One column: the dashboard scrolls as a region, so every card is on one page.
		expect(grid().getAttribute("data-pages")).toBe("1");
		await expect.element(screen.getByRole("heading", { name: "Submissions" })).toBeInTheDocument();
		expect(top("Content")).toBeLessThan(top("Status"));
		expect(top("Status")).toBeLessThan(top("Submissions"));
	});

	it("pages cards in priority order so each keeps its minimum height", () => {
		const cards = Array.from({ length: 12 }, (_, index) => ({ key: String(index), weight: 1 }));
		const keys = (pages: Array<Array<Array<{ key: string }>>>) =>
			pages.map((columns) => columns.map((column) => column.map((card) => card.key)));
		// 11rem cards with 1rem gaps: three fit a 35rem column, never more than three.
		expect(keys(dashboardPages(cards.slice(0, 9), { columns: 3, heightRem: 35 }))).toEqual([
			[
				["0", "3", "6"],
				["1", "4", "7"],
				["2", "5", "8"],
			],
		]);
		expect(placeCards(cards, 3, 200).placed).toBe(3 * MAX_CARDS_PER_COLUMN);
		// Too many: the first page keeps the first cards, and the page tabs take some height.
		const pages = keys(dashboardPages(cards, { columns: 3, heightRem: 30 }));
		expect(pages[0]).toEqual([
			["0", "3"],
			["1", "4"],
			["2", "5"],
		]);
		expect(
			pages.map((columns) =>
				columns
					.flat()
					.map(Number)
					.toSorted((a, b) => a - b),
			),
		).toEqual([
			[0, 1, 2, 3, 4, 5],
			[6, 7, 8, 9, 10, 11],
		]);
		// A taller card counts its own minimum height, and a card never jumps ahead of another.
		const tall = [{ key: "a", minRem: 17 }, ...cards.slice(0, 5)];
		const [first] = keys(dashboardPages(tall, { columns: 2, heightRem: 30 }));
		expect(first).toEqual([["a"], ["0", "1"]]);
		// Phones: one column, one page that scrolls as a region.
		expect(dashboardPages(cards, { columns: 1, heightRem: 30 })).toEqual([[cards]]);
	});
});
