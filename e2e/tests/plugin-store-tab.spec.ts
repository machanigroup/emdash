/**
 * The plugin store is the Store tab of the Plugins page on a multi-site admin.
 *
 * The e2e fixture is a single-site deployment, so the manifest is answered here as a site of a
 * multi-site deployment, and the site's store is mocked; the store's server side has its own tests.
 */

import type { Route } from "@playwright/test";

import { test, expect } from "../fixtures";

const SITE_ID = "site-homes";

function json(route: Route, data: unknown) {
	return route.fulfill({
		status: 200,
		contentType: "application/json",
		body: JSON.stringify({ data }),
	});
}

test.describe("Plugin store tab", () => {
	test.beforeEach(async ({ admin, page }) => {
		await admin.devBypassAuth();
		await page.route(/\/_emdash\/api\/manifest$/, async (route) => {
			const response = await route.fetch();
			const body = (await response.json()) as { data?: Record<string, unknown> };
			const manifest = body.data ?? (body as Record<string, unknown>);
			manifest.multiSite = { siteId: SITE_ID, orgId: "org-svasa" };
			return route.fulfill({ response, body: JSON.stringify(body) });
		});
		await page.route(
			new RegExp("/_emdash/api/multisite/plugin-store/sites/" + SITE_ID + "$"),
			(route) =>
				json(route, {
					site: { id: SITE_ID, name: "Svasa Homes" },
					canManageStore: false,
					tokenConfigured: true,
					lastCheck: null,
					items: [],
				}),
		);
	});

	test("the old store address opens the Store tab, and the sidebar has one Plugins entry", async ({
		admin,
		page,
	}) => {
		await admin.goto("/plugins/store");
		await expect(page).toHaveURL(/\/plugins-manager\?tab=store$/);
		await expect(page.getByRole("tab", { name: "Store" })).toHaveAttribute("aria-selected", "true");
		await expect(page.getByText("No plugins listed yet")).toBeVisible();

		const nav = page.locator("aside[aria-label='Admin navigation']");
		await expect(nav.getByRole("link", { name: "Plugins", exact: true })).toBeVisible();
		await expect(nav.getByRole("link", { name: "Plugin store" })).toHaveCount(0);

		await page.getByRole("tab", { name: "Installed" }).click();
		await expect(page).toHaveURL(/\/plugins-manager$/);
		await expect(page.getByRole("tab", { name: "Installed" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
	});
});
