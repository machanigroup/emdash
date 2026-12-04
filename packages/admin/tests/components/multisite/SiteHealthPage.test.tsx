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
		const rows = screen.getByRole("row");
		expect(rows.elements()).toHaveLength(4);
	});

	// Each check also sits, hidden at this width, under the site's name for narrow tables, so the
	// visible one is the last match.
	it("flags a failed webhook, missing backups, unregistered files and a missed schedule", async () => {
		const screen = await render(<SiteHealthPage />);
		const row = screen.getByRole("row", { name: /Svasa Life/ });
		await expect.element(row.getByText("Webhook failed (HTTP 502)").last()).toBeVisible();
		await expect.element(row.getByText("No backups").last()).toBeVisible();
		await expect.element(row.getByText("3 unregistered files").last()).toBeVisible();
		await expect.element(row.getByText("1 not published on time").last()).toBeVisible();
	});

	it("reports a site whose database can't be reached", async () => {
		const screen = await render(<SiteHealthPage />);
		const row = screen.getByRole("row", { name: /Azara Beach/ });
		await expect.element(row.getByText("Unreachable").last()).toBeVisible();
		const healthyRow = screen.getByRole("row", { name: /Machani Group/ });
		await expect.element(healthyRow.getByText("Reachable").last()).toBeVisible();
		await expect.element(healthyRow.getByText("Webhook delivered").last()).toBeVisible();
	});
});
