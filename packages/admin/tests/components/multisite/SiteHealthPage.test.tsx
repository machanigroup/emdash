import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { SiteHealthPage } from "../../../src/components/multisite/SiteHealthPage";
import type { SiteHealth } from "../../../src/lib/api/multisite-ops";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({ fetchSiteHealth: vi.fn() }));
vi.mock("../../../src/lib/api/multisite-ops", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/multisite-ops")),
	...api,
}));

const healthy: SiteHealth = {
	siteId: "s1",
	siteName: "Machani Group",
	orgId: "o1",
	orgName: "Machani",
	status: "active",
	database: { reachable: true, latencyMs: 12 },
	lastPublish: {
		at: new Date(Date.now() - 3_600_000).toISOString(),
		collection: "posts",
		id: "p1",
	},
	lastWebhook: {
		at: new Date().toISOString(),
		event: "content:publish",
		status: "success",
		httpStatus: 200,
	},
	backup: { lastAt: new Date(Date.now() - 86_400_000).toISOString(), scheduled: true },
	media: { count: 42, unregisteredFiles: 0, scanComplete: true },
	scheduled: {
		upcoming: 2,
		overdue: 0,
		rejected: 0,
		scheduler: { status: "healthy", lastCompletedAt: new Date().toISOString() },
	},
};

const failing: SiteHealth = {
	...healthy,
	siteId: "s2",
	siteName: "Svasa Life",
	orgName: "Svasa",
	lastWebhook: { ...healthy.lastWebhook!, status: "failed", httpStatus: 502 },
	backup: { lastAt: null, scheduled: false },
	media: { count: 7, unregisteredFiles: 3, scanComplete: true },
	scheduled: { ...healthy.scheduled!, upcoming: 0, overdue: 1 },
};

const unreachable: SiteHealth = {
	...healthy,
	siteId: "s3",
	siteName: "Azara Beach",
	orgName: "Azara",
	database: { reachable: false, latencyMs: null },
	lastPublish: null,
	lastWebhook: null,
	backup: null,
	media: null,
	scheduled: null,
};

beforeEach(() => {
	vi.clearAllMocks();
	window.history.replaceState(null, "", "/");
	api.fetchSiteHealth.mockResolvedValue({
		items: [healthy, failing, unreachable],
		checkedAt: new Date().toISOString(),
	});
});

describe("SiteHealthPage", () => {
	it("shows a row per site and names the sites that need attention", async () => {
		const screen = await render(<SiteHealthPage />);
		await expect.element(screen.getByText("2 sites need attention")).toBeVisible();
		await expect.element(screen.getByText("Svasa Life, Azara Beach")).toBeVisible();
		expect(screen.getByRole("row").elements()).toHaveLength(4);
	});

	it("names three sites that need attention and counts the rest", async () => {
		api.fetchSiteHealth.mockResolvedValue({
			items: ["A", "B", "C", "D", "E"].map((name, index) => ({
				...failing,
				siteId: `s${index}`,
				siteName: name,
			})),
			checkedAt: new Date().toISOString(),
		});
		const screen = await render(<SiteHealthPage />);
		await expect.element(screen.getByText("A, B, C and 2 more")).toBeVisible();
	});

	it("counts a site's problems and shows the most recent ones on its line", async () => {
		const screen = await render(<SiteHealthPage />);
		const row = screen.getByRole("row", { name: /Svasa Life/ });
		await expect.element(row.getByText("4 problems")).toBeVisible();
		await expect.element(row.getByText("Webhook failed")).toBeVisible();
		await expect.element(row.getByText("No backups")).toBeVisible();
		await expect
			.element(screen.getByRole("row", { name: /Machani Group/ }).getByText("Healthy"))
			.toBeVisible();
	});

	it("opens every check of a site in a side panel", async () => {
		const screen = await render(<SiteHealthPage />);
		await screen.getByRole("button", { name: "Show checks for Svasa Life" }).click();
		const panel = screen.getByRole("dialog", { name: "Svasa Life" });
		await expect.element(panel.getByText("Webhook failed (HTTP 502)")).toBeVisible();
		await expect.element(panel.getByText("3 unregistered files")).toBeVisible();
		await expect.element(panel.getByText("1 not published on time")).toBeVisible();
		expect(new URLSearchParams(window.location.search).get("site")).toBe("s2");
		await panel.getByRole("button", { name: "Close" }).click();
		await expect.element(panel).not.toBeInTheDocument();
	});

	it("reports a site whose database can't be reached", async () => {
		const screen = await render(<SiteHealthPage />);
		await expect
			.element(screen.getByRole("row", { name: /Azara Beach/ }).getByText("Unreachable"))
			.toBeVisible();
		await expect
			.element(screen.getByRole("row", { name: /Machani Group/ }).getByText("Healthy"))
			.toBeVisible();
	});

	it("shows 50 sites a page", async () => {
		api.fetchSiteHealth.mockResolvedValue({
			items: Array.from({ length: 60 }, (_, index) => ({
				...healthy,
				siteId: `s${index}`,
				siteName: `Site ${index + 1}`,
			})),
			checkedAt: new Date().toISOString(),
		});
		const screen = await render(<SiteHealthPage />);
		await expect.element(screen.getByText("1–50 of 60")).toBeVisible();
		await screen.getByRole("button", { name: "Next page" }).click();
		await expect.element(screen.getByText("51–60 of 60")).toBeVisible();
		expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
	});
});
