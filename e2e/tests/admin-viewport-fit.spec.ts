import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures";

/** Three phones, a tablet and two desktops. */
const SCREENS = [
	{ width: 375, height: 667 },
	{ width: 390, height: 844 },
	{ width: 430, height: 932 },
	{ width: 768, height: 1024 },
	{ width: 1280, height: 800 },
	{ width: 1440, height: 900 },
] as const;

/** Opens an admin page at a desktop size, where the shell's sidebar shows it is ready, then resizes. */
async function openAt(
	page: Page,
	open: () => Promise<void>,
	screen: { width: number; height: number },
) {
	await page.setViewportSize({ width: 1280, height: 800 });
	await open();
	await page.setViewportSize(screen);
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

/** Visible tables inside a box that scrolls them sideways. */
function tablesScrollingSideways(page: Page) {
	return page.evaluate(() =>
		[...document.querySelectorAll("table")]
			.filter((table) => table.getClientRects().length > 0)
			.filter((table) => {
				for (let box = table.parentElement; box; box = box.parentElement) {
					const overflowX = getComputedStyle(box).overflowX;
					if (/auto|scroll/.test(overflowX) && box.scrollWidth > box.clientWidth + 1) return true;
				}
				return false;
			})
			.map((table) => table.getAttribute("aria-label") ?? table.className.slice(0, 40)),
	);
}

test.describe("the admin fits the screen", () => {
	test.beforeEach(async ({ admin }) => {
		await admin.devBypassAuth();
	});

	for (const screen of SCREENS) {
		const phone = screen.width < 768;
		const tablet = screen.width >= 768 && screen.width < 1024;

		test(`the dashboard at ${screen.width}x${screen.height}`, async ({ admin, page }) => {
			await openAt(page, () => admin.goToDashboard(), screen);
			await admin.waitForLoading();
			await expect(page.getByTestId("dashboard-grid")).toBeVisible();
			await expect(page.getByTestId("dashboard-ops")).toBeVisible();

			expect(await windowScroll(page)).toEqual({ down: 0, sideways: 0 });
			if (tablet) {
				// Tablets start with the icon rail, so the dashboard gets two full-width columns.
				await expect(page.locator('[data-sidebar="sidebar"]').first()).toHaveAttribute(
					"data-state",
					"collapsed",
				);
			}
			const dashboard = page.getByTestId("dashboard");
			if (phone) {
				// On phones the dashboard is the one region that scrolls inside the fixed shell.
				expect(await tablesScrollingSideways(page)).toEqual([]);
			} else {
				const overflow = await dashboard.evaluate(
					(element) => element.scrollHeight - element.clientHeight,
				);
				expect(overflow).toBeLessThanOrEqual(1);
			}
		});

		test(`a content list at ${screen.width}x${screen.height}`, async ({ admin, page }) => {
			await openAt(page, () => admin.goToContent("posts"), screen);
			await admin.waitForLoading();

			expect(await windowScroll(page)).toEqual({ down: 0, sideways: 0 });
			if (phone) expect(await tablesScrollingSideways(page)).toEqual([]);
		});
	}
});
