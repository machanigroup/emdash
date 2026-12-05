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

/** The dashboard's built-in cards, most important first (plugin widgets go before insights). */
const CARD_PRIORITY = [
	"attention",
	"publishing",
	"health",
	"tasks",
	"activity",
	"leads",
	"overview",
	"content",
	"recent",
	"upcoming",
	"insights",
	"company-insights",
];

/** The least height of a dashboard card: its header and about three rows (11rem). */
const CARD_MIN_HEIGHT = 176;
/** Cards whose key content needs more: Needs attention's counts and Site health's five checks (17rem). */
const CARD_MIN_HEIGHTS: Record<string, number> = { attention: 272, health: 272 };
/** Cards that show all their content without scrolling from 1280 wide. */
const FULLY_SHOWN_ON_DESKTOP = new Set(["health"]);

/**
 * Every dashboard card on the grid's current page: whether its header shows, its height, and
 * whether anything outside its body is clipped. Only a card's body may scroll.
 */
function dashboardCards(page: Page) {
	return page.getByTestId("dashboard-grid").evaluate((grid) => {
		const viewport = { width: window.innerWidth, height: window.innerHeight };
		const dashboard = document.querySelector<HTMLElement>('[data-testid="dashboard"]')!;
		const region = dashboard.getBoundingClientRect();
		return Array.from(grid.querySelectorAll<HTMLElement>("[data-dashboard-card]"), (cell) => {
			const card = cell.firstElementChild as HTMLElement | null;
			const heading = cell.querySelector("h2");
			const body = cell.querySelector<HTMLElement>('[role="region"]');
			const box = cell.getBoundingClientRect();
			const head = heading?.getBoundingClientRect();
			const clipped: string[] = [];
			if (cell.scrollHeight > cell.clientHeight + 1) clipped.push("cell");
			if (card && card.scrollHeight > card.clientHeight + 1) clipped.push("card");
			if (card && card.scrollWidth > card.clientWidth + 1) clipped.push("card sideways");
			if (body) {
				const inner = body.getBoundingClientRect();
				if (inner.bottom > box.bottom + 1 || inner.top < box.top - 1) clipped.push("body");
				if (inner.height < 1) clipped.push("no body");
			}
			return {
				key: cell.dataset.dashboardCard!,
				header:
					!!head &&
					head.height > 0 &&
					head.top >= box.top - 1 &&
					head.bottom <= box.bottom + 1 &&
					head.left >= -1 &&
					head.right <= viewport.width + 1,
				height: Math.round(box.height),
				// Past the bottom of the dashboard region, the card would be cut off (a region that
				// scrolls, as on phones, can show it).
				belowRegion: box.bottom > region.bottom + 1,
				bodyScrolls: !!body && body.scrollHeight > body.clientHeight + 1,
				clipped,
			};
		});
	});
}

const LONG_TITLE =
	"How the Machani Group moved forty-two company websites, their redirects and every custom field without losing a single comment";
const RTL_TITLE = "دليل شامل لإعادة تصميم صفحات الشركات مع الحفاظ على جميع الروابط والتعليقات";

/**
 * Realistic dashboard data: every list the dashboard APIs return that has titled rows gets 30 of
 * them, alternating long English and Arabic titles, so cards hold more than they can show.
 */
async function seedLongLists(page: Page) {
	await page.route("**/_emdash/api/dashboard**", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		// A request the page drops (it navigated, or the test ended) has nothing left to seed.
		const response = await route.fetch().catch(() => null);
		if (!response) return route.abort().catch(() => {});
		if (!(response.headers()["content-type"] ?? "").includes("application/json")) {
			return route.fulfill({ response }).catch(() => {});
		}
		const json = await response.json().catch(() => undefined);
		if (json === undefined) return route.fulfill({ response }).catch(() => {});
		const grow = (value: unknown): unknown => {
			if (Array.isArray(value)) {
				const rows = value.map(grow);
				const sample = rows.find(
					(row): row is Record<string, unknown> =>
						!!row &&
						typeof row === "object" &&
						typeof (row as { title?: unknown }).title === "string",
				);
				if (!sample) return rows;
				return Array.from({ length: 30 }, (_, index) => ({
					...sample,
					...(typeof sample.id === "string" ? { id: `${sample.id}-${index}` } : {}),
					title: index % 2 === 0 ? `${LONG_TITLE} ${index}` : `${RTL_TITLE} ${index}`,
				}));
			}
			if (value && typeof value === "object") {
				return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, grow(item)]));
			}
			return value;
		};
		await route.fulfill({ response, json: grow(json) }).catch(() => {});
	});
}

test.describe("the admin fits the screen", () => {
	test.beforeEach(async ({ admin }) => {
		await admin.devBypassAuth();
	});

	// Dashboard requests still in flight when a test ends must not fail the next test.
	test.afterEach(async ({ page }) => {
		await page.unrouteAll({ behavior: "ignoreErrors" });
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

		test(`every dashboard card at ${screen.width}x${screen.height}`, async ({ admin, page }) => {
			await seedLongLists(page);
			await openAt(page, () => admin.goToDashboard(), screen);
			await admin.waitForLoading();
			const grid = page.getByTestId("dashboard-grid");
			await expect(grid).toBeVisible();
			await expect(page.getByTestId("dashboard-needs-attention")).toBeVisible();

			const pages = Number(await grid.getAttribute("data-pages"));
			const tabs = page.getByTestId("dashboard-pages").getByRole("tab");
			if (phone) expect(pages).toBe(1);
			if (pages > 1) await expect(tabs).toHaveCount(pages);
			const seen: string[] = [];
			const pageOf = new Map<string, number>();
			for (let index = 0; index < pages; index++) {
				if (index > 0) {
					await tabs.nth(index).click();
					await expect(grid).toHaveAttribute("data-page", String(index));
				}
				const cards = await dashboardCards(page);
				expect(cards.length, `page ${index + 1} has cards`).toBeGreaterThan(0);
				for (const card of cards) {
					expect(card.header, `${card.key}: header shows`).toBe(true);
					expect(card.height, `${card.key}: at least the minimum height`).toBeGreaterThanOrEqual(
						CARD_MIN_HEIGHTS[card.key] ?? CARD_MIN_HEIGHT,
					);
					if (screen.width >= 1280 && FULLY_SHOWN_ON_DESKTOP.has(card.key)) {
						expect(card.bodyScrolls, `${card.key}: all of it shows`).toBe(false);
					}
					expect(card.clipped, `${card.key}: nothing clipped outside its body`).toEqual([]);
					if (!phone) expect(card.belowRegion, `${card.key}: inside the screen`).toBe(false);
				}
				seen.push(...cards.map((card) => card.key));
				for (const card of cards) pageOf.set(card.key, index);
				expect(await windowScroll(page)).toEqual({ down: 0, sideways: 0 });
			}
			// Each card shows once; the most important are on the first page, and a card moves to a
			// later page only after every card of lower priority has.
			expect(new Set(seen).size).toBe(seen.length);
			for (const key of ["attention", "publishing", "health", "tasks"]) {
				if (pageOf.has(key)) expect(pageOf.get(key), `${key} on the first page`).toBe(0);
			}
			const order = CARD_PRIORITY.filter((key) => pageOf.has(key)).map((key) => pageOf.get(key)!);
			expect(order).toEqual(order.toSorted((a, b) => a - b));
		});

		test(`a content list at ${screen.width}x${screen.height}`, async ({ admin, page }) => {
			await openAt(page, () => admin.goToContent("posts"), screen);
			await admin.waitForLoading();

			expect(await windowScroll(page)).toEqual({ down: 0, sideways: 0 });
			if (phone) expect(await tablesScrollingSideways(page)).toEqual([]);
		});
	}
});
