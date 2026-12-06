import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import type { SiteStore, StoreItem, StoreOverview } from "../../../src/lib/api/plugin-store";
import { render as baseRender } from "../../utils/render";

const render = (ui: React.ReactElement) =>
	baseRender(ui, { wrapper: ({ children }) => <Toasty>{children}</Toasty> });

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, ...props }: any) => (
			<a href={String(to ?? "")} {...props}>
				{children}
			</a>
		),
	};
});

const api = vi.hoisted(() => ({
	fetchSiteStore: vi.fn(),
	installStorePlugin: vi.fn(),
	removeStorePlugin: vi.fn(),
	checkStoreReleases: vi.fn(),
	fetchStoreOverview: vi.fn(),
	saveStoreToken: vi.fn(),
	removeStoreToken: vi.fn(),
	addStoreRepo: vi.fn(),
	removeStoreRepo: vi.fn(),
	setStoreApproval: vi.fn(),
}));
vi.mock("../../../src/lib/api/plugin-store", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/plugin-store")),
	...api,
}));
const client = vi.hoisted(() => ({ fetchManifest: vi.fn() }));
vi.mock("../../../src/lib/api/client", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/client")),
	...client,
}));

const { SitePluginStorePage, StoreRemoveButton } =
	await import("../../../src/components/plugin-store/SitePluginStorePage");
const { DeploymentPluginStorePage } =
	await import("../../../src/components/plugin-store/DeploymentPluginStorePage");

const auditLog: StoreItem = {
	slug: "audit-log",
	repo: "machanigroup/emdash-plugins",
	name: "Audit Log",
	description:
		"Tracks who changed what: content saves, publishing, scheduling, deletions and media uploads.",
	latestVersion: "0.4.0",
	tag: "audit-log@0.4.0",
	releaseUrl: "https://github.com/machanigroup/emdash-plugins/releases/tag/audit-log%400.4.0",
	releaseNotes: "Adds filters to the history.",
	publishedAt: new Date().toISOString(),
	capabilities: [
		"content:read",
		"content:revisions:read",
		"content:write",
		"media:read",
		"users:read",
	],
	routes: [{ name: "admin", public: false }],
	blocks: [],
	error: null,
	approved: true,
	approvedAt: new Date().toISOString(),
	checkedAt: new Date().toISOString(),
	availability: "built-in",
	builtInVersion: "0.3.0",
	updateNeedsCmsRelease: true,
};
const webhooks: StoreItem = {
	...auditLog,
	slug: "webhook-notifier",
	name: "Webhook Notifier",
	description: "Calls a URL when content is published, to rebuild a static site.",
	latestVersion: "0.3.0",
	tag: "webhook-notifier@0.3.0",
	capabilities: ["content:read", "network:request"],
	updateNeedsCmsRelease: false,
};
const forms: StoreItem = {
	...auditLog,
	slug: "forms",
	name: "Forms",
	latestVersion: "1.0.0",
	routes: [
		{ name: "admin", public: false },
		{ name: "submit", public: true },
	],
	blocks: [{ type: "tresa.vehicle_spec", label: "Vehicle spec" }],
	availability: "not-in-build",
	builtInVersion: null,
	updateNeedsCmsRelease: false,
};

const siteStore: SiteStore = {
	site: { id: "site-1", name: "Azara Beach House, the long company name" },
	canManageStore: false,
	items: [
		{ ...auditLog, installed: true, installedVersion: "0.3.0" },
		{ ...webhooks, installed: false, installedVersion: null },
		{ ...forms, installed: false, installedVersion: null },
	],
	lastCheck: { at: new Date().toISOString(), errors: [] },
	tokenConfigured: true,
};

const TOKEN = "github_pat_secretValueThatMustNotRender";

const overview: StoreOverview = {
	token: {
		configured: true,
		updatedAt: new Date().toISOString(),
		updatedBy: "u1",
		updatedByName: "Asha Admin",
	},
	repos: [{ repo: "machanigroup/emdash-plugins", addedAt: new Date().toISOString() }],
	items: [auditLog, { ...webhooks, approved: false }, { ...forms, approved: false }],
	sites: [
		{
			id: "site-1",
			name: "Machani Group",
			orgName: "Machani",
			status: "active",
			plugins: {
				"audit-log": { installed: true, installedVersion: "0.3.0" },
				"webhook-notifier": { installed: false, installedVersion: null },
			},
		},
		{
			id: "site-2",
			name: "Svasa Life",
			orgName: "Svasa",
			status: "active",
			plugins: {
				"audit-log": { installed: false, installedVersion: null },
				"webhook-notifier": { installed: true, installedVersion: "0.3.0" },
			},
		},
	],
	lastCheck: { at: new Date().toISOString(), errors: [] },
};

/** Fails when the page scrolls sideways or an element reaches past the main column. */
function expectNoOverflow(root: HTMLElement) {
	const doc = document.documentElement;
	expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
	const bounds = root.getBoundingClientRect();
	const spilled = [...root.querySelectorAll<HTMLElement>("*")].filter((element) => {
		const rect = element.getBoundingClientRect();
		if (rect.width === 0 || rect.height === 0) return false;
		return rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
	});
	expect(spilled.map((element) => element.outerHTML.slice(0, 120))).toEqual([]);
}

beforeEach(async () => {
	vi.clearAllMocks();
	document.documentElement.dir = "ltr";
	await page.viewport(1280, 900);
	client.fetchManifest.mockResolvedValue({ multiSite: { siteId: "site-1" } });
	api.fetchSiteStore.mockResolvedValue(siteStore);
	api.fetchStoreOverview.mockResolvedValue(overview);
	api.installStorePlugin.mockResolvedValue({ installed: true, installedVersion: "0.3.0" });
	api.removeStorePlugin.mockResolvedValue({ installed: false, installedVersion: null });
	api.saveStoreToken.mockResolvedValue(undefined);
});

describe("SitePluginStorePage", () => {
	it("lists the approved plugins with install state, permissions and update notes", async () => {
		const screen = await render(<SitePluginStorePage />);
		await expect.element(screen.getByRole("heading", { name: "Audit Log" })).toBeVisible();
		await expect.element(screen.getByText("Running v0.3.0")).toBeVisible();
		await expect.element(screen.getByText("Update available")).toBeVisible();
		await expect.element(screen.getByText("content:revisions:read").first()).toBeVisible();
		await expect
			.element(screen.getByText(/Installs from its release without a CMS release/))
			.toBeVisible();
		expect(api.fetchSiteStore).toHaveBeenCalledWith("site-1");
		await expect
			.element(
				screen
					.getByRole("listitem")
					.filter({ hasText: "Forms" })
					.getByRole("button", { name: "Install" }),
			)
			.toBeEnabled();
	});

	it("is titled Plugins and shows the page's tabs when it is the Store tab", async () => {
		const screen = await render(<SitePluginStorePage tabs={<nav aria-label="Plugin tabs" />} />);
		await expect.element(screen.getByRole("heading", { name: "Plugins", level: 1 })).toBeVisible();
		await expect
			.element(screen.getByRole("navigation", { name: "Plugin tabs" }))
			.toBeInTheDocument();
	});

	it("keeps an installed plugin listed while its new release awaits approval", async () => {
		api.fetchSiteStore.mockResolvedValue({
			...siteStore,
			items: [{ ...forms, approved: false, installed: true, installedVersion: "1.0.0" }],
		});
		const screen = await render(<SitePluginStorePage />);
		await expect.element(screen.getByText("New release awaiting approval")).toBeVisible();
		await expect.element(screen.getByText("Installed", { exact: true })).toBeVisible();
	});

	it("installs on this site, and points an installed plugin to the Installed tab", async () => {
		const screen = await render(<SitePluginStorePage />);
		const webhookRow = screen.getByRole("listitem").filter({ hasText: "Webhook Notifier" });
		await webhookRow.getByRole("button", { name: "Install" }).click();
		expect(api.installStorePlugin).toHaveBeenCalledWith("site-1", "webhook-notifier");

		const auditRow = screen.getByRole("listitem").filter({ hasText: "Audit Log" });
		await expect.element(auditRow.getByText("Installed", { exact: true })).toBeVisible();
		await expect
			.element(auditRow.getByRole("link", { name: "View in Installed" }))
			.toHaveAttribute("href", "/plugins-manager");
		expect(auditRow.getByRole("button", { name: "Remove" }).query()).toBeNull();
	});

	it("removes a store plugin from the site after asking", async () => {
		const screen = await render(
			<StoreRemoveButton siteId="site-1" siteName="Acme" slug="audit-log" name="Audit Log" />,
		);
		await screen.getByRole("button", { name: "Remove from this site" }).click();
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog.getByText(/Its stored data stays/)).toBeVisible();
		expect(api.removeStorePlugin).not.toHaveBeenCalled();
		await dialog.getByRole("button", { name: "Remove" }).click();
		expect(api.removeStorePlugin).toHaveBeenCalledWith("site-1", "audit-log");
	});

	for (const [width, dir] of [
		[360, "ltr"],
		[360, "rtl"],
		[1280, "rtl"],
	] as const) {
		it(`fits at ${width}px (${dir})`, async () => {
			await page.viewport(width, 900);
			document.documentElement.dir = dir;
			const screen = await render(<SitePluginStorePage />);
			await expect.element(screen.getByRole("heading", { name: "Audit Log" })).toBeVisible();
			expectNoOverflow(screen.container);
		});
	}
});

describe("DeploymentPluginStorePage", () => {
	it("shows that a token is set without ever showing it, and clears the field after saving", async () => {
		const screen = await render(<DeploymentPluginStorePage />);
		await expect.element(screen.getByText("Token set")).toBeVisible();
		const input = screen.getByLabelText("Replace the token");
		await expect.element(input).toHaveAttribute("type", "password");
		await userEvent.fill(input, TOKEN);
		await screen.getByRole("button", { name: "Save token" }).click();
		expect(api.saveStoreToken).toHaveBeenCalledWith(TOKEN);
		await expect.element(input).toHaveValue("");
		expect(document.body.innerHTML).not.toContain(TOKEN);
	});

	it("approves listings and installs per site", async () => {
		api.setStoreApproval.mockResolvedValue({ ...webhooks, approved: true });
		const screen = await render(<DeploymentPluginStorePage />);
		await expect.element(screen.getByRole("heading", { name: "Webhook Notifier" })).toBeVisible();
		await screen.getByRole("button", { name: "Install Audit Log on Svasa Life" }).click();
		expect(api.installStorePlugin).toHaveBeenCalledWith("site-2", "audit-log");
		await expect
			.element(screen.getByRole("button", { name: "Install Webhook Notifier on Machani Group" }))
			.toBeDisabled();
		await screen.getByRole("switch").nth(1).click();
		expect(api.setStoreApproval).toHaveBeenCalledWith("webhook-notifier", true);
	});

	it("shows what a release declares before it is approved: permissions, routes and blocks", async () => {
		const screen = await render(<DeploymentPluginStorePage />);
		await expect.element(screen.getByRole("heading", { name: "Forms" })).toBeVisible();
		await expect.element(screen.getByText("Routes").first()).toBeVisible();
		await expect.element(screen.getByText("submit", { exact: true })).toBeVisible();
		await expect.element(screen.getByText("Public", { exact: true })).toBeVisible();
		await expect.element(screen.getByText("Editor blocks")).toBeVisible();
		await expect.element(screen.getByText("Vehicle spec")).toBeVisible();
		await expect.element(screen.getByText("tresa.vehicle_spec")).toBeVisible();
	});

	for (const [width, dir] of [
		[360, "ltr"],
		[360, "rtl"],
	] as const) {
		it(`fits at ${width}px (${dir})`, async () => {
			await page.viewport(width, 900);
			document.documentElement.dir = dir;
			const screen = await render(<DeploymentPluginStorePage />);
			await expect.element(screen.getByRole("heading", { name: "Audit Log" })).toBeVisible();
			expectNoOverflow(screen.container);
		});
	}
});
