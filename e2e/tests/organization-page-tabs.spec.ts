import type { Page } from "@playwright/test";

import { AdminPage, expect, test } from "../fixtures";

/**
 * The organization page after its people tabs moved to the Users page (#144): it shows Sites,
 * People and Extra access, People opens the Users page, and old links to the moved tabs land
 * there too. Checked at the layout suite's six sizes, where the window never scrolls and
 * nothing scrolls sideways.
 */

const SCREENS = [
	{ width: 375, height: 667 },
	{ width: 390, height: 844 },
	{ width: 430, height: 932 },
	{ width: 768, height: 1024 },
	{ width: 1280, height: 800 },
	{ width: 1440, height: 900 },
] as const;

const ORG_ID = "org-tabs-spec";
const SITE_NAME = "Acme Corporation International Holdings Website";

/** Answers the organization APIs for ORG_ID: the single-site fixture has no organization. */
async function mockOrganization(page: Page) {
	const json = (data: unknown) => ({
		status: 200,
		contentType: "application/json",
		body: JSON.stringify({ data }),
	});
	const org = {
		id: ORG_ID,
		slug: "tabs-spec",
		name: "Machani Group Holdings and Diversified Industries International",
		viewerRole: 50,
		canManageMembers: true,
		canManageSites: true,
		contentLocales: null,
		sites: [
			{
				id: "site-tabs-spec",
				orgId: ORG_ID,
				slug: "acme",
				name: SITE_NAME,
				databaseRef: "default",
				storageRef: null,
				status: "active",
				hostnames: ["www.acme-corporation-international-holdings-example.com"],
				primaryHostname: "www.acme-corporation-international-holdings-example.com",
				url: null,
			},
		],
		members: [
			{ userId: "u-1", email: "priya@example.com", name: "Priya", role: 50, siteRoles: [] },
		],
		invites: [],
		teams: [],
		roles: [],
		inviteEmail: false,
		resourceAccess: true,
	};
	await page.route(new RegExp("/_emdash/api/multisite/orgs/" + ORG_ID + "$"), (route) =>
		route.fulfill(json(org)),
	);
	await page.route(/\/_emdash\/api\/multisite\/roles$/, (route) =>
		route.fulfill(json({ items: [] })),
	);
	await page.route(
		new RegExp("/_emdash/api/multisite/orgs/" + ORG_ID + "/(access|collections)"),
		(route) => route.fulfill(json({ items: [] })),
	);
}

/** How far the browser window itself scrolls, down and sideways. */
function windowScroll(page: Page) {
	return page.evaluate(() => {
		const scroller = document.scrollingElement!;
		return {
			down: scroller.scrollHeight - scroller.clientHeight,
			sideways: scroller.scrollWidth - scroller.clientWidth,
		};
	});
}

async function openOrganization(page: Page, search = "") {
	const admin = new AdminPage(page);
	await page.goto("/_emdash/api/setup/dev-bypass?redirect=/_emdash/api/auth/me");
	await page.waitForURL((next) => next.pathname === "/_emdash/api/auth/me", { timeout: 30_000 });
	await mockOrganization(page);
	await page.goto("/_emdash/admin/organizations/" + ORG_ID + search);
	await admin.waitForHydration();
	await admin.dismissOnboardingModal();
	await admin.waitForLoading();
}

for (const screen of SCREENS) {
	const phone = screen.width < 768;

	test.describe(`organization page at ${screen.width}x${screen.height}`, () => {
		test.beforeEach(async ({ page }) => {
			await page.setViewportSize(screen);
		});

		test("shows Sites, People and Extra access, and People opens the Users page", async ({
			page,
		}) => {
			await openOrganization(page);
			const main = page.locator("main");
			await expect(main.getByText(SITE_NAME).filter({ visible: true }).first()).toBeVisible();
			await expect(main.getByRole("button", { name: "Add member" })).toHaveCount(0);
			await expect(main.getByRole("heading", { name: "Teams" })).toHaveCount(0);
			expect(await windowScroll(page)).toEqual({ down: 0, sideways: 0 });

			if (phone) {
				// Phones choose the section from a select instead of the tab row.
				await main.getByRole("combobox", { name: "Section" }).click();
				const options = page.getByRole("option");
				await expect(options).toHaveText([/^Sites/, /^People/, "Extra access"]);
				await options.filter({ hasText: /^People/ }).click();
			} else {
				const tabs = main.getByRole("tab").filter({ visible: true });
				await expect(tabs).toHaveText([/^Sites/, /^People/, "Extra access"]);
				await tabs.filter({ hasText: /^People/ }).click();
			}
			await page.waitForURL((url) => url.pathname.endsWith("/users"));
			expect(new URL(page.url()).searchParams.get("org")).toBe(ORG_ID);
		});

		test("old links to the moved tabs open the Users page", async ({ page }) => {
			await openOrganization(page, "?tab=invites");
			await page.waitForURL((url) => url.pathname.endsWith("/users"));
			const search = new URL(page.url()).searchParams;
			expect(search.get("org")).toBe(ORG_ID);
			expect(search.get("tab")).toBe("invitations");
			expect(await windowScroll(page)).toEqual({ down: 0, sideways: 0 });
		});
	});
}
