import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import type { NotFoundSummary, Redirect } from "../../src/lib/api/redirects.js";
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
	vi.mocked(fetch404Summary).mockResolvedValue([]);
	await page.viewport(1280, 800);
});

const lastSeen = "2026-10-29T10:00:00.000Z";
const lastSeenText = new Intl.DateTimeFormat("en").format(new Date(lastSeen));
const hitsText = (count: number) => `${count.toLocaleString("en")} ${count === 1 ? "hit" : "hits"}`;

/** The element showing a text: the table and the cards are both in the page, and the width shows one. */
function shownText(container: Element, text: string) {
	const element = [...container.querySelectorAll("*")].find(
		(candidate) =>
			candidate.childElementCount === 0 &&
			candidate.textContent?.trim() === text &&
			candidate.getClientRects().length > 0,
	);
	if (!element) throw new Error(`${text} isn't shown`);
	return element;
}

function expectInside(element: Element, box: DOMRect) {
	const bounds = element.getBoundingClientRect();
	expect(bounds.width).toBeGreaterThan(0);
	expect(bounds.left).toBeGreaterThanOrEqual(box.left);
	expect(bounds.right).toBeLessThanOrEqual(box.right);
}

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

describe("Redirects at phone width", () => {
	it.each(["ltr", "rtl"] as const)(
		"shows each redirect's source, destination, code, hits and group in a 360px column in %s",
		async (dir) => {
			const screen = await render(
				<Toasty>
					<div data-testid="column" dir={dir} style={{ width: 360 }}>
						<Redirects />
					</div>
				</Toasty>,
			);
			await expect.element(screen.getByText(fifty[0]!.source).first()).toBeInTheDocument();
			const column = screen.getByTestId("column").element();
			const box = column.getBoundingClientRect();
			for (const item of fifty.slice(0, 3)) {
				const texts = [item.source, item.destination, String(item.type), hitsText(item.hits)];
				if (item.groupName) texts.push(item.groupName);
				for (const text of texts) expectInside(shownText(column, text), box);
			}
			expect(layoutOverflow(column)).toEqual(FITS);
		},
	);

	it.each(["ltr", "rtl"] as const)(
		"shows each 404's path, hits, last visit and actions in a 360px column in %s",
		async (dir) => {
			const notFound: NotFoundSummary[] = [
				{ path: `${longPath}-missing`, count: 12_345, lastSeen, topReferrer: null },
				{ path: `/${"x".repeat(90)}`, count: 3, lastSeen, topReferrer: null },
				{ path: "/team", count: 1, lastSeen, topReferrer: null },
			];
			vi.mocked(fetch404Summary).mockResolvedValue(notFound);
			const screen = await render(
				<Toasty>
					<div data-testid="column" dir={dir} style={{ width: 360 }}>
						<Redirects />
					</div>
				</Toasty>,
			);
			await screen.getByRole("tab", { name: "404 Errors" }).click();
			await expect.element(screen.getByText("/team", { exact: true })).toBeVisible();
			const column = screen.getByTestId("column").element();
			const box = column.getBoundingClientRect();
			for (const item of notFound) {
				const path = shownText(column, item.path);
				expectInside(path, box);
				const cell = path.closest("td")!;
				for (const text of [hitsText(item.count), lastSeenText]) {
					expectInside(shownText(cell, text), box);
				}
				for (const name of [
					`Create redirect for ${item.path}`,
					`Mark ${item.path} as Gone (410)`,
				]) {
					const action = screen.getByRole("button", { name, exact: true });
					await expect.element(action).toBeVisible();
					expectInside(action.element(), box);
				}
			}
			expect(layoutOverflow(column)).toEqual(FITS);
		},
	);
});
