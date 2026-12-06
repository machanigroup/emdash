import { expect, test } from "../fixtures";

test.describe("Legacy theme marketplace routes", () => {
	test.beforeEach(async ({ admin }) => {
		await admin.devBypassAuth();
	});

	test("redirects /themes/marketplace to the Plugins page", async ({ admin, page }) => {
		await admin.goto("/themes/marketplace");
		await admin.waitForShell();

		await expect(page).toHaveURL(/\/plugins-manager\?tab=store$/);
		await expect(page.getByRole("heading", { level: 1, name: "Plugins" })).toBeVisible();
	});

	test("hides /themes/marketplace/minimal-blog", async ({ admin, page }) => {
		await admin.goto("/themes/marketplace/minimal-blog");
		await admin.waitForShell();

		await expect(page.getByRole("heading", { name: "Page Not Found" })).toBeVisible();
		await expect(page.getByText("Marketplace browsing is no longer available.")).toBeVisible();
	});
});
