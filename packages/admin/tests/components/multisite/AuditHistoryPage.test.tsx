import { Toasty } from "@cloudflare/kumo";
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
const rollback = vi.hoisted(() => ({ fetchRollbackPreview: vi.fn(), rollBackToRevision: vi.fn() }));
vi.mock("../../../src/lib/api/rollback", () => rollback);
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
	window.history.replaceState(null, "", "/");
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
		await expect.element(launch).toHaveTextContent(/published “Launch”/);
		const upload = screen.getByRole("row", { name: /Svasa Life/ });
		await expect.element(upload).toHaveTextContent(/^EmDash uploaded/);
	});

	it("names the date of a restored version", async () => {
		ops.fetchAuditHistory.mockResolvedValue({
			items: [entry({ action: "restore_version", restoredFrom: "2026-10-14T09:30:00.000Z" })],
		});
		const screen = await render(<AuditHistoryPage />);
		await expect
			.element(screen.getByRole("row", { name: /Launch/ }))
			.toHaveTextContent(/restored the version of “Launch” from .*2026/);
	});

	it("offers Roll back on publish rows, and explains when the version is gone", async () => {
		ops.fetchAuditHistory.mockResolvedValue({
			items: [
				entry({ revisionId: "rev-1", versionAvailable: true }),
				entry({
					key: "s1:e2",
					title: "Old news",
					revisionId: "rev-0",
					versionAvailable: false,
				}),
				entry({ key: "s1:e3", title: "Draft only", action: "update" }),
			],
		});
		const screen = await render(<AuditHistoryPage />);
		await screen.getByRole("button", { name: "Show the change to Launch" }).click();
		await expect
			.element(
				screen.getByRole("dialog", { name: "Launch" }).getByRole("button", {
					name: "Roll back to this version",
				}),
			)
			.toBeEnabled();
		await screen.getByRole("button", { name: "Show the change to Old news" }).click();
		const old = screen.getByRole("dialog", { name: "Old news" });
		await expect
			.element(old.getByRole("button", { name: "Roll back to this version" }))
			.toBeDisabled();
		await expect
			.element(old)
			.toHaveTextContent("This version was removed before published versions were kept.");
		await screen.getByRole("button", { name: "Show the change to Draft only" }).click();
		await expect.element(screen.getByRole("dialog", { name: "Draft only" })).toBeVisible();
		expect(screen.getByRole("button", { name: /Roll back/ }).elements()).toHaveLength(0);
	});

	it("rolls back on the row's site after confirming", async () => {
		ops.fetchAuditHistory.mockResolvedValue({
			items: [entry({ siteId: "s2", revisionId: "rev-1", versionAvailable: true })],
		});
		rollback.fetchRollbackPreview.mockResolvedValue({
			revision: {
				id: "rev-1",
				createdAt: "2026-10-14 09:30:00",
				publishedAt: "2026-10-14 09:30:00",
				author: { id: "u-priya", name: "Priya" },
				data: { title: "Launch" },
			},
			entry: {
				collection: "posts",
				id: "p1",
				locale: "en",
				status: "published",
				liveRevisionId: "rev-2",
				draftRevisionId: null,
			},
			live: { revisionId: "rev-2", data: { title: "Relaunch" } },
			collection: {
				label: "Posts",
				labelSingular: "Post",
				fields: { title: { kind: "string", label: "Title" } },
			},
		});
		rollback.rollBackToRevision.mockResolvedValue({ id: "p1" });
		const screen = await render(<AuditHistoryPage />, { wrapper: Toasty });
		await screen.getByRole("button", { name: "Show the change to Launch" }).click();
		await screen.getByRole("button", { name: "Roll back to this version" }).click();

		const dialog = screen.getByRole("dialog").filter({ hasText: "Roll back and publish" });
		await expect.element(dialog).toHaveTextContent(/by .?Priya.? goes live now/);
		await expect.element(dialog).toHaveTextContent("Changed the title");
		expect(rollback.fetchRollbackPreview).toHaveBeenCalledWith({
			siteId: "s2",
			revisionId: "rev-1",
		});
		await dialog.getByRole("button", { name: "Roll back and publish" }).click();
		await vi.waitFor(() =>
			expect(rollback.rollBackToRevision).toHaveBeenCalledWith(
				{ siteId: "s2", revisionId: "rev-1" },
				{ publish: true },
			),
		);
	});

	it("filters to a person and downloads the same filter as CSV", async () => {
		const screen = await render(<AuditHistoryPage />);
		await screen.getByRole("button", { name: "Show the change to Launch" }).click();
		await screen.getByRole("button", { name: "Show only this person's changes" }).click();
		await vi.waitFor(() =>
			expect(ops.fetchAuditHistory).toHaveBeenLastCalledWith(
				expect.objectContaining({ userId: "u-priya" }),
				undefined,
				50,
				{ signal: expect.any(AbortSignal) },
			),
		);
		expect(new URLSearchParams(window.location.search).get("user")).toBe("u-priya");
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
