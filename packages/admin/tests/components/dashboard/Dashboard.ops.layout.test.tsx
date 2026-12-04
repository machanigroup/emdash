import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import type { DashboardStats } from "../../../src/lib/api/dashboard";
import type { DashboardOverview } from "../../../src/lib/api/dashboard-overview.js";
import type { SiteHealth } from "../../../src/lib/api/multisite-ops.js";
import { FITS, layoutOverflow } from "../../utils/layout";
import { render } from "../../utils/render.tsx";
import { emptyStats, filledOverview, LONG_TITLE, manifest, ORGS, SITE_HEALTH } from "./fixtures.js";

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, params, search: _search, ...props }: any) => {
			let href = String(to ?? "");
			for (const [key, value] of Object.entries((params ?? {}) as Record<string, string>)) {
				href = href.replace(key === "_splat" ? "$" : `$${key}`, value);
			}
			return (
				<a href={href} {...props}>
					{children}
				</a>
			);
		},
	};
});

const mocks = vi.hoisted(() => ({
	user: vi.fn(),
	stats: vi.fn<() => Promise<DashboardStats>>(),
	overview: vi.fn<(since?: string | null) => Promise<DashboardOverview>>(),
	reviews: vi.fn<() => Promise<{ count: number } | null>>(),
	unread: vi.fn<() => Promise<{ count: number } | null>>(),
	store: vi.fn<() => Promise<{ updates: number } | null>>(),
	orgs: vi.fn(),
	health: vi.fn<() => Promise<{ items: SiteHealth[]; checkedAt: string }>>(),
}));

vi.mock("../../../src/lib/api/current-user", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../src/lib/api/current-user")>()),
	useCurrentUser: () => mocks.user(),
}));

vi.mock("../../../src/lib/api/dashboard", async () => ({
	...(await vi.importActual("../../../src/lib/api/dashboard")),
	fetchDashboardStats: () => mocks.stats(),
}));

vi.mock("../../../src/lib/api/dashboard-overview.js", async () => ({
	...(await vi.importActual("../../../src/lib/api/dashboard-overview.js")),
	fetchDashboardOverview: (since?: string | null) => mocks.overview(since),
	fetchReviewSummary: () => mocks.reviews(),
	fetchUnreadSummary: () => mocks.unread(),
	fetchPluginStoreSummary: () => mocks.store(),
}));

vi.mock("../../../src/lib/api/multisite-ops.js", async () => ({
	...(await vi.importActual("../../../src/lib/api/multisite-ops.js")),
	fetchSiteHealth: () => mocks.health(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual("../../../src/lib/api")),
	fetchOrganizations: () => mocks.orgs(),
	fetchManifest: async () => ({ ...manifest, multiSite: { siteId: "mg-main", orgId: "mg" } }),
	fetchSwitcherSites: async () => [
		{
			id: "mg-main",
			name: "Machani Group website",
			orgId: "mg",
			orgName: "Machani Group",
			role: 50,
			url: null,
		},
	],
}));

vi.mock("../../../src/lib/api/calendar.js", async () => ({
	...(await vi.importActual("../../../src/lib/api/calendar.js")),
	fetchCalendarPage: async () => ({ items: [] }),
}));

const { Dashboard } = await import("../../../src/components/Dashboard");

/** The admin's main column at 360 and 1280px screens (see MAIN_COLUMN_WIDTHS). */
const WIDTHS = [
	[360, 312],
	[1280, 972],
] as const;
const cases = WIDTHS.flatMap(([screen, column]) =>
	(["ltr", "rtl"] as const).map((dir) => [screen, column, dir] as const),
);

beforeEach(() => {
	vi.clearAllMocks();
	window.localStorage.clear();
	mocks.user.mockReturnValue({
		data: { id: "me", name: "Venkata Ramana Subramanian", email: "v@example.com", role: 50 },
	});
	mocks.stats.mockResolvedValue(emptyStats());
	mocks.overview.mockResolvedValue(filledOverview());
	mocks.reviews.mockResolvedValue({ count: 12 });
	mocks.unread.mockResolvedValue({ count: 1_204 });
	mocks.store.mockResolvedValue({ updates: 3 });
	mocks.orgs.mockResolvedValue({ items: ORGS, canCreate: true, canMonitor: true });
	mocks.health.mockResolvedValue({ items: SITE_HEALTH, checkedAt: new Date().toISOString() });
});

async function renderInColumn(screenWidth: number, width: number, dir: "ltr" | "rtl") {
	await page.viewport(screenWidth, 900);
	const screen = await render(
		<div data-testid="column" dir={dir} style={{ width }}>
			<Dashboard manifest={{ ...manifest, multiSite: { siteId: "mg-main", orgId: "mg" } }} />
		</div>,
	);
	return { screen, column: screen.getByTestId("column").element() };
}

describe("Dashboard fits the admin's main column", () => {
	it.each(cases)(
		"this site on a %ipx screen (%ipx column, %s)",
		async (screenWidth, width, dir) => {
			const { screen, column } = await renderInColumn(screenWidth, width, dir);
			await expect.element(screen.getByText(`Asha Rao published ${LONG_TITLE}`)).toBeVisible();
			await expect.element(screen.getByText("2 checks failing")).toBeVisible();
			await expect.element(screen.getByRole("tab", { name: "All companies" })).toBeVisible();

			expect(layoutOverflow(column)).toEqual(FITS);
		},
	);

	it.each(cases)(
		"all companies on a %ipx screen (%ipx column, %s)",
		async (screenWidth, width, dir) => {
			const { screen, column } = await renderInColumn(screenWidth, width, dir);
			await userEvent.click(screen.getByRole("tab", { name: "All companies" }));
			await expect.element(screen.getByTestId("company-card").first()).toBeVisible();
			await expect.element(screen.getByText("No sites yet")).toBeVisible();

			expect(layoutOverflow(column)).toEqual(FITS);
		},
	);

	it("puts the widgets in three columns at 1280px and one at 360px", async () => {
		const wide = await renderInColumn(1280, 972, "ltr");
		await expect.element(wide.screen.getByTestId("dashboard-team-activity")).toBeVisible();
		const left = (id: string) => wide.screen.getByTestId(id).element().getBoundingClientRect().left;
		expect(left("dashboard-publishing")).toBeGreaterThan(left("dashboard-needs-attention"));
		expect(left("dashboard-site-health")).toBeGreaterThan(left("dashboard-publishing"));

		await wide.screen.unmount();
		const narrow = await renderInColumn(360, 312, "ltr");
		await expect.element(narrow.screen.getByTestId("dashboard-team-activity")).toBeVisible();
		const lefts = [
			"dashboard-needs-attention",
			"dashboard-publishing",
			"dashboard-site-health",
		].map((id) => narrow.screen.getByTestId(id).element().getBoundingClientRect().left);
		expect(new Set(lefts.map(Math.round)).size).toBe(1);
	});
});
