import * as React from "react";
import { afterAll, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../dist/styles.css";
import { render } from "../../utils/render.tsx";

const counts = (base: number) => ({
	staleDrafts: base + 1,
	inReview: base + 2,
	publishedLast12Weeks: base + 3,
	notUpdated: base + 4,
	scheduledThisWeek: base + 5,
	missingSeoDescription: base + 6,
	imagesMissingAlt: base + 7,
});

vi.mock("../../../src/lib/api/client", async () => {
	const actual = await vi.importActual<typeof import("../../../src/lib/api/client")>(
		"../../../src/lib/api/client",
	);
	const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
	return {
		...actual,
		apiFetch: vi.fn(async (url: string) => {
			if (url.includes("/multisite/insights")) {
				return json({
					generatedAt: "2026-12-05T09:00:00.000Z",
					items: [
						{
							siteId: "s-1",
							siteName: "Tresa Motors and Commercial Vehicles",
							orgId: "o-1",
							orgName: "Tresa",
							counts: counts(10),
						},
						{
							siteId: "s-2",
							siteName: "Svasa Homes",
							orgId: "o-2",
							orgName: "Svasa",
							counts: null,
						},
						{
							siteId: "s-3",
							siteName: "Machani Infra",
							orgId: "o-3",
							orgName: "Machani",
							counts: counts(1200),
						},
					],
				});
			}
			return json({});
		}),
	};
});

const { CompanyInsights } = await import("../../../src/components/dashboard/CompanyInsights");

/** Three phones, a tablet and two desktops, as the admin's layout rule lists them. */
const SCREENS = [
	{ width: 375, height: 667 },
	{ width: 390, height: 844 },
	{ width: 430, height: 932 },
	{ width: 768, height: 1024 },
	{ width: 1280, height: 800 },
	{ width: 1440, height: 900 },
] as const;

/** Elements inside the card that scroll, or would need to scroll, sideways. */
function sidewaysOverflow(card: HTMLElement) {
	const edge = card.getBoundingClientRect().right + 1;
	return [card, ...card.querySelectorAll<HTMLElement>("*")]
		.filter((element) => element.getClientRects().length > 0)
		.filter((element) => {
			const style = getComputedStyle(element);
			if (/auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1) {
				return true;
			}
			return element.getBoundingClientRect().right > edge;
		})
		.map(
			(element) =>
				element.tagName.toLowerCase() +
				(element.dataset.testid ? `#${element.dataset.testid}` : ""),
		);
}

function visible(element: Element | null) {
	return !!element && element.getClientRects().length > 0;
}

describe("CompanyInsights layout", () => {
	afterAll(async () => {
		await page.viewport(1280, 800);
	});

	for (const screen of SCREENS) {
		it(`never scrolls sideways at ${screen.width}x${screen.height}`, async () => {
			await page.viewport(screen.width, screen.height);
			const result = await render(
				<div style={{ width: "100%", padding: 0 }}>
					<CompanyInsights />
				</div>,
			);
			await expect.element(result.getByTestId("company-insights")).toBeVisible();
			const card = result.getByTestId("company-insights").element() as HTMLElement;
			const table = card.querySelector('[data-testid="company-insights-table"]');
			const rows = card.querySelector('[data-testid="company-insights-rows"]');

			// The full table only where it fits; stacked rows on phones and tablets.
			if (screen.width < 1024) {
				expect(visible(rows)).toBe(true);
				expect(visible(table)).toBe(false);
			} else {
				expect(visible(table)).toBe(true);
				expect(visible(rows)).toBe(false);
			}
			expect(sidewaysOverflow(card)).toEqual([]);
			expect(document.scrollingElement!.scrollWidth).toBeLessThanOrEqual(screen.width);
		});
	}

	for (const width of [320, 640, 880, 900, 1100]) {
		it(`fits a ${width}px wide card on a wide screen`, async () => {
			await page.viewport(1440, 900);
			const result = await render(
				<div style={{ width }}>
					<CompanyInsights />
				</div>,
			);
			await expect.element(result.getByTestId("company-insights")).toBeVisible();
			const card = result.getByTestId("company-insights").element() as HTMLElement;
			const table = card.querySelector('[data-testid="company-insights-table"]');
			expect(visible(table)).toBe(width >= 896);
			expect(sidewaysOverflow(card)).toEqual([]);
		});
	}

	it("shows a site's three key numbers in its row and the rest in its details", async () => {
		await page.viewport(390, 844);
		const result = await render(<CompanyInsights />);
		const row = result.getByRole("button", { name: /Machani Infra/ });
		await expect.element(row).toBeVisible();
		await expect.element(row).toHaveTextContent(/In review\s*1,202/);
		await expect.element(row).toHaveTextContent(/Idle\s*1,201/);
		await expect.element(row).toHaveTextContent(/Published\s*1,203/);
		await expect.element(row).not.toHaveTextContent(/1,207/);

		await row.click();
		const dialog = result.getByRole("dialog");
		await expect.element(dialog.getByText("Machani Infra")).toBeVisible();
		const details = dialog.getByTestId("company-insights-details");
		await expect.element(details.getByText("Images without alt text")).toBeVisible();
		await expect.element(details.getByText("1,207")).toBeVisible();
		await expect.element(details.getByText("Not updated 6+ months")).toBeVisible();
		await expect.element(dialog.getByRole("button", { name: "Open site" })).toBeVisible();

		await dialog.getByRole("button", { name: "Close" }).click();
		await expect.element(result.getByRole("dialog")).not.toBeInTheDocument();
	});

	it("says when a site's numbers couldn't be read", async () => {
		await page.viewport(390, 844);
		const result = await render(<CompanyInsights />);
		const row = result.getByRole("button", { name: /Svasa Homes/ });
		await expect.element(row).toHaveTextContent(/Unavailable/);
		await row.click();
		await expect
			.element(result.getByRole("dialog").getByText("This site's numbers couldn't be read."))
			.toBeVisible();
	});
});
