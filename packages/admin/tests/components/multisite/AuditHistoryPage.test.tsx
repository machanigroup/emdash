import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import {
	AuditHistoryPage,
	dayEnd,
	dayStart,
} from "../../../src/components/multisite/AuditHistoryPage";
import type { AuditEntry } from "../../../src/lib/api/multisite-ops";
import { render } from "../../utils/render";

const ops = vi.hoisted(() => ({ fetchAuditHistory: vi.fn() }));
const api = vi.hoisted(() => ({ fetchOrganizations: vi.fn(), fetchSwitcherSites: vi.fn() }));
vi.mock("../../../src/lib/api/multisite-ops", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/multisite-ops")),
	...ops,
}));
vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

const entry = (overrides: Partial<AuditEntry>): AuditEntry => ({
	key: "s1:e1",
	siteId: "s1",
	siteName: "Machani Group",
	orgId: "o1",
	orgName: "Machani",
	timestamp: "2026-11-03T10:00:00.000Z",
	action: "publish",
	resourceType: "content",
	resourceId: "p1",
	collection: "posts",
	title: "Launch",
	userId: "u-priya",
	userName: "Priya",
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchOrganizations.mockResolvedValue({ items: [], canCreate: true, canMonitor: true });
	api.fetchSwitcherSites.mockResolvedValue([]);
	ops.fetchAuditHistory.mockResolvedValue({
		items: [
			entry({}),
			entry({
				key: "s2:e2",
				siteName: "Svasa Life",
				orgName: "Svasa",
				action: "media:upload",
				collection: null,
				title: null,
				resourceId: "m1",
				userId: null,
				userName: null,
			}),
		],
	});
});

describe("AuditHistoryPage", () => {
	it("lists changes from every site with who made them", async () => {
		const screen = await render(<AuditHistoryPage />);
		const launch = screen.getByRole("row", { name: /Launch/ });
		await expect.element(launch).toHaveTextContent("Machani Group");
		await expect.element(launch).toHaveTextContent("Published");
		const upload = screen.getByRole("row", { name: /Svasa Life/ });
		await expect.element(upload).toHaveTextContent("System");
		await expect.element(upload).toHaveTextContent("Uploaded media");
	});

	it("names the date of a restored version", async () => {
		ops.fetchAuditHistory.mockResolvedValue({
			items: [entry({ action: "restore_version", restoredFrom: "2026-10-14T09:30:00.000Z" })],
		});
		const screen = await render(<AuditHistoryPage />);
		await expect
			.element(screen.getByRole("row", { name: /Launch/ }))
			.toHaveTextContent(/Restored version from .*2026/);
	});

	it("filters to a person and downloads the same filter as CSV", async () => {
		const screen = await render(<AuditHistoryPage />);
		await screen.getByRole("button", { name: "Priya" }).click();
		await vi.waitFor(() =>
			expect(ops.fetchAuditHistory).toHaveBeenLastCalledWith(
				expect.objectContaining({ userId: "u-priya" }),
				undefined,
			),
		);
		const link = screen.getByRole("link", { name: "Download CSV" });
		await expect.element(link).toHaveAttribute("href", expect.stringContaining("userId=u-priya"));
		await expect.element(link).toHaveAttribute("href", expect.stringContaining("format=csv"));
	});

	it("turns a date range into whole local days", () => {
		const start = dayStart("2026-11-03")!;
		const end = dayEnd("2026-11-03")!;
		expect(new Date(end).getTime() - new Date(start).getTime()).toBe(24 * 60 * 60 * 1000);
		expect(new Date(start).getHours()).toBe(0);
		expect(dayStart("")).toBeUndefined();
	});
});
