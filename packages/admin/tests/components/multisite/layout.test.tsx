import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { AuditHistoryTable } from "../../../src/components/multisite/AuditHistoryPage";
import { OrganizationPage } from "../../../src/components/multisite/OrganizationPage";
import { PeoplePage } from "../../../src/components/multisite/PeoplePage";
import { SiteHealthTable } from "../../../src/components/multisite/SiteHealthPage";
import type { OrganizationDetail, PersonSummary } from "../../../src/lib/api";
import type { AuditEntry, SiteHealth } from "../../../src/lib/api/multisite-ops";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../../utils/layout";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchOrganization: vi.fn(),
	fetchSiteRefs: vi.fn(),
	fetchPeople: vi.fn(),
	endPersonSessions: vi.fn(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
		<a className={className}>{children}</a>
	),
}));

const longOrg = "Machani Group Holdings and Diversified Industries International";
const longSite = "Acme Corporation International Holdings Website";
const longHost = "www.acme-corporation-international-holdings-example.com";
const longEmail = "priya.venkataramanasubramanian@machanigroup-holdings-international.com";

const organization: OrganizationDetail = {
	id: "org-1",
	slug: "machani-group-holdings",
	name: longOrg,
	viewerRole: 50,
	canManageMembers: true,
	canManageSites: true,
	sites: [
		{
			id: "site-a",
			orgId: "org-1",
			slug: "acme",
			name: longSite,
			databaseRef: "acme",
			storageRef: null,
			status: "active",
			hostnames: ["acme.example.com", longHost],
			primaryHostname: "acme.example.com",
			url: "https://acme.example.com",
		},
	],
	members: [
		{
			userId: "u-1",
			email: longEmail,
			name: "Priya Venkataramana Subramanian",
			role: 50,
			siteRoles: [],
		},
	],
	invites: [
		{
			email: longEmail.replace("priya", "invited"),
			role: 40,
			createdAt: "2026-11-24T00:00:00.000Z",
		},
	],
};

const person: PersonSummary = {
	userId: "u-1",
	email: longEmail,
	name: "Priya Venkataramana Subramanian",
	deploymentRole: 50,
	disabled: false,
	lastLoginAt: null,
	activeSessions: 17,
	organizations: [
		{
			orgId: "o-1",
			orgName: longOrg,
			role: 50,
			siteRoles: [{ siteId: "s-1", siteName: longSite, role: 30 }],
		},
		{ orgId: "o-2", orgName: "Acme", role: 30, siteRoles: [] },
	],
};

const health: SiteHealth = {
	siteId: "s1",
	siteName: longSite,
	orgId: "o1",
	orgName: longOrg,
	status: "active",
	database: { reachable: true, latencyMs: 12 },
	lastPublish: null,
	lastWebhook: {
		at: new Date().toISOString(),
		event: "content:publish",
		status: "failed",
		httpStatus: 502,
	},
	backup: { lastAt: null, scheduled: false },
	media: { count: 4200, unregisteredFiles: 3, scanComplete: false },
	scheduled: {
		upcoming: 2,
		overdue: 1,
		rejected: 0,
		scheduler: { status: "stale", lastCompletedAt: null },
	},
};

const auditEntry: AuditEntry = {
	key: "a1",
	siteId: "s1",
	siteName: longSite,
	orgId: "o1",
	orgName: longOrg,
	timestamp: "2026-12-04T06:00:00.000Z",
	action: "publish",
	resourceType: "content",
	revisionId: "rev-1",
	versionAvailable: true,
	userId: "u-1",
	userName: "Priya Venkataramana Subramanian",
	collection: "announcements_and_press_releases",
	resourceId: "01M8ZV4WJWFWM12Y4G06JKRHGN",
	title:
		"Announcing the opening of our new flagship residential development in the heart of the city",
};

beforeEach(() => {
	api.fetchOrganization.mockResolvedValue(organization);
	api.fetchSiteRefs.mockResolvedValue({ databases: ["default", "acme"], storages: ["default"] });
	api.fetchPeople.mockResolvedValue({ items: [person], canManageSessions: true });
});

/** Waits for a visible element with this text: the table and the phone cards both hold each row. */
async function expectVisibleText(
	screen: {
		getByText: (text: string, options?: { exact?: boolean }) => { elements: () => Element[] };
	},
	text: string,
) {
	await vi.waitFor(() =>
		expect(
			screen
				.getByText(text, { exact: true })
				.elements()
				.some((element) => element.checkVisibility()),
		).toBe(true),
	);
}

/** Opens a tab of the organization page: a tab, or on phones an option of the Section picker. */
async function openTab(screen: Awaited<ReturnType<typeof render>>, name: RegExp) {
	const tab = screen.getByRole("tab", { name }).elements()[0] as HTMLElement | undefined;
	if (tab?.checkVisibility()) return tab.click();
	await screen.getByRole("combobox", { name: "Section" }).click();
	const option = screen.getByRole("option", { name });
	await expect.element(option).toBeVisible();
	(option.element() as HTMLElement).click();
}

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

async function renderInColumn(width: number, dir: "ltr" | "rtl", ui: React.ReactNode) {
	const screen = await render(
		<Toasty>
			<div data-testid="column" dir={dir} style={{ width }}>
				{ui}
			</div>
		</Toasty>,
	);
	return { screen, column: screen.getByTestId("column").element() };
}

describe("multi-site screens fit the admin's main column", () => {
	it.each(cases)("Organization page tabs at %ipx (%s)", async (width, dir) => {
		window.history.replaceState(null, "", "/");
		const { screen, column } = await renderInColumn(width, dir, <OrganizationPage orgId="org-1" />);
		await expectVisibleText(screen, longSite);
		expect(layoutOverflow(column)).toEqual(FITS);
		await openTab(screen, /Members/);
		await expectVisibleText(screen, longEmail);
		expect(layoutOverflow(column)).toEqual(FITS);
		await openTab(screen, /Invitations/);
		await expect.element(screen.getByRole("button", { name: "Resend invitation" })).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it("Organization page uses the whole column on wide screens", async () => {
		window.history.replaceState(null, "", "/?tab=members");
		const width = MAIN_COLUMN_WIDTHS[3];
		const { screen, column } = await renderInColumn(
			width,
			"ltr",
			<OrganizationPage orgId="org-1" />,
		);
		await expectVisibleText(screen, longEmail);
		const table = column.querySelector("table")!;
		expect(table.getBoundingClientRect().width).toBeGreaterThan(width - 4);
	});

	it.each(["/", "/?tab=members"])(
		"Organization filter bar draws its search and add button at the filter height (%s)",
		async (path) => {
			window.history.replaceState(null, "", path);
			const { screen } = await renderInColumn(
				MAIN_COLUMN_WIDTHS[3],
				"rtl",
				<OrganizationPage orgId="org-1" />,
			);
			const search = screen.getByRole("searchbox");
			await expect.element(search).toBeVisible();
			const add = screen.getByRole("button", { name: path === "/" ? "Add site" : "Add member" });
			const searchHeight = Math.round(search.element().getBoundingClientRect().height);
			const addHeight = Math.round(add.element().getBoundingClientRect().height);
			expect(searchHeight).toBeGreaterThanOrEqual(36);
			expect(addHeight).toBe(searchHeight);
		},
	);

	it("Members are cards with 40px targets on phones", async () => {
		window.history.replaceState(null, "", "/?tab=members");
		const { screen, column } = await renderInColumn(
			MAIN_COLUMN_WIDTHS[0],
			"ltr",
			<OrganizationPage orgId="org-1" />,
		);
		await expectVisibleText(screen, longEmail);
		expect(column.querySelector("table")!.checkVisibility()).toBe(false);
		const remove = screen
			.getByRole("button", { name: "Remove Priya Venkataramana Subramanian" })
			.elements()
			.find((element) => element.checkVisibility())!;
		const box = remove.getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(40);
		expect(box.width).toBeGreaterThanOrEqual(40);
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)("Edit site dialog at %ipx (%s)", async (width, dir) => {
		window.history.replaceState(null, "", "/");
		const { screen } = await renderInColumn(width, dir, <OrganizationPage orgId="org-1" />);
		await screen.getByRole("button", { name: `Edit ${longSite}` }).click();
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog.getByText(longHost)).toBeInTheDocument();
		const body = dialog.element().querySelector("form")!;
		expect(layoutOverflow(body)).toEqual(FITS);
	});

	it.each(cases)("People at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(width, dir, <PeoplePage />);
		await expectVisibleText(screen, longEmail);
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)("Site health table at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(
			width,
			dir,
			<SiteHealthTable
				items={Array.from({ length: 50 }, (_, index) => ({ ...health, siteId: `s${index}` }))}
				onOpen={() => {}}
				pagination={{ pageSize: 50, onPageSizeChange: () => {}, onNext: () => {} }}
			/>,
		);
		await expectVisibleText(screen, longSite);
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)("Audit history table at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(
			width,
			dir,
			<AuditHistoryTable
				items={Array.from({ length: 50 }, (_, index) => ({ ...auditEntry, key: `a${index}` }))}
				onOpen={() => {}}
				pagination={{ pageSize: 50, onPageSizeChange: () => {}, onNext: () => {} }}
			/>,
		);
		await expectVisibleText(
			screen,
			`Priya Venkataramana Subramanian published “${auditEntry.title}”`,
		);
		expect(layoutOverflow(column)).toEqual(FITS);
	});
});
