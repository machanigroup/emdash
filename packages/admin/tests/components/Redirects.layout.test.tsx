import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import type { Redirect } from "../../src/lib/api/redirects.js";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render.js";

vi.mock("../../src/lib/api/redirects.js", () => ({
	createRedirect: vi.fn(),
	deleteRedirect: vi.fn(),
	fetch404Summary: vi.fn(),
	fetchRedirects: vi.fn(),
	updateRedirect: vi.fn(),
}));

import { Redirects } from "../../src/components/Redirects.js";
import { fetch404Summary, fetchRedirects } from "../../src/lib/api/redirects.js";

const longPath = "/campaigns/2026/spring-launch/landing-pages/a-very-long-path-segment-for-layout";

function redirect(index: number, overrides: Partial<Redirect> = {}): Redirect {
	return {
		id: `r-${index}`,
		source: `${longPath}-${index}`,
		destination: `/${"b".repeat(60)}-${index}`,
		type: 301,
		isPattern: false,
		enabled: index % 7 !== 0,
		hits: index * 1_234,
		lastHitAt: null,
		groupName: index % 3 === 0 ? "Spring launch 2026 landing pages moved from the old site" : null,
		auto: index % 5 === 0,
		createdAt: "2026-08-10T00:00:00.000Z",
		updatedAt: "2026-08-10T00:00:00.000Z",
		...overrides,
	};
}

const fifty = Array.from({ length: 50 }, (_, index) => redirect(index + 1));

vi.mocked(fetchRedirects).mockResolvedValue({
	items: fifty,
	nextCursor: "next",
	loopRedirectIds: ["r-2"],
});
vi.mocked(fetch404Summary).mockResolvedValue([]);

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

afterEach(async () => {
	await page.viewport(1280, 800);
});

describe("Redirects layout", () => {
	it.each(cases)("fits a %ipx column in %s without sideways scrolling", async (width, dir) => {
		const screen = await render(
			<Toasty>
				<div data-testid="column" dir={dir} style={{ width }}>
					<Redirects />
				</div>
			</Toasty>,
		);
		await expect.element(screen.getByText(fifty[0]!.source).first()).toBeInTheDocument();
		const column = screen.getByTestId("column").element();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(["ltr", "rtl"] as const)(
		"shows 50 redirects and their page controls within one 1280x800 screen in %s",
		async (dir) => {
			await page.viewport(1280, 800);
			const screen = await render(
				<Toasty>
					<div dir={dir} style={{ width: 972, padding: 24 }}>
						<Redirects />
					</div>
				</Toasty>,
			);
			await expect.element(screen.getByText(fifty[0]!.source).first()).toBeVisible();
			const rows = screen.getByRole("table").element().querySelectorAll("tbody tr");
			expect(rows).toHaveLength(50);
			const next = screen.getByRole("button", { name: "Next page" });
			await expect.element(next).toBeVisible();
			expect(next.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(800);
			expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(800);
		},
	);

	it.each([
		["table", 972],
		["card", 360],
	] as const)("dims a disabled redirect in its %s", async (_layout, width) => {
		const screen = await render(
			<Toasty>
				<div style={{ width }}>
					<Redirects />
				</div>
			</Toasty>,
		);
		// Redirect 7 is disabled and redirect 1 is enabled.
		await expect.element(screen.getByText(fifty[0]!.source).first()).toBeInTheDocument();
		// The table and the cards are both in the page, and the column's width shows one of them.
		const shown = (text: string) => {
			const element = screen
				.getByText(text)
				.elements()
				.find((candidate) => candidate.getClientRects().length > 0);
			if (!element) throw new Error(`${text} isn't shown`);
			return element;
		};
		const opacity = (element: Element) => {
			let total = 1;
			for (let node: Element | null = element; node; node = node.parentElement) {
				total *= Number(getComputedStyle(node).opacity);
			}
			return total;
		};
		expect(opacity(shown(fifty[6]!.destination))).toBeCloseTo(0.5);
		expect(opacity(shown(fifty[6]!.source))).toBeCloseTo(0.5);
		expect(opacity(shown(fifty[0]!.destination))).toBe(1);
	});
});
