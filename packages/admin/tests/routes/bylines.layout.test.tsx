import { Toast } from "@cloudflare/kumo";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { fetchBylines } from "../../src/lib/api";
import type { BylineSummary } from "../../src/lib/api/bylines";
import { BylinesPage } from "../../src/routes/bylines";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render.tsx";
import { QueryWrapper } from "../utils/test-helpers.tsx";

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return { ...actual, useNavigate: () => vi.fn(), useSearch: () => ({}) };
});

vi.mock("../../src/lib/api/client.js", async () => {
	const actual = await vi.importActual("../../src/lib/api/client.js");
	return { ...actual, fetchManifest: vi.fn().mockResolvedValue({}) };
});

vi.mock("../../src/lib/api", async () => {
	const actual = await vi.importActual("../../src/lib/api");
	return {
		...actual,
		fetchBylines: vi.fn(),
		createByline: vi.fn(),
		deleteByline: vi.fn(),
		fetchUsers: vi.fn().mockResolvedValue({ items: [] }),
		fetchByline: vi.fn().mockResolvedValue(null),
		fetchBylineTranslations: vi.fn().mockResolvedValue({ items: [] }),
	};
});

vi.mock("../../src/lib/api/byline-fields.js", async () => {
	const actual = await vi.importActual("../../src/lib/api/byline-fields.js");
	return { ...actual, listBylineFields: vi.fn().mockResolvedValue({ items: [] }) };
});

const longName = "Priya Venkataramana Subramanian of the Regional Newsroom Partnership";

const fifty: BylineSummary[] = Array.from({ length: 50 }, (_, index) => ({
	id: `b-${index}`,
	slug: `regional-newsroom-partnership-contributor-${index}`,
	displayName: `${longName} ${index}`,
	bio: "A visiting writer who covers city hall, transit, housing, and the regional economy for partner newsrooms.",
	avatarMediaId: null,
	websiteUrl: `https://example.com/contributors/regional-newsroom-partnership/${index}`,
	userId: index % 2 === 0 ? null : `user-${index}`,
	isGuest: index % 2 === 0,
	locale: "en",
	translationGroup: null,
	createdAt: "2026-01-01",
	updatedAt: "2026-01-01",
}));

vi.mocked(fetchBylines).mockResolvedValue({ items: fifty, nextCursor: "next" });

function Page() {
	return (
		<QueryWrapper>
			<Toast.Provider>
				<BylinesPage />
			</Toast.Provider>
		</QueryWrapper>
	);
}

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

// Common phone, tablet and desktop screens.
const screens = [
	[375, 667],
	[390, 844],
	[430, 932],
	[768, 1024],
	[1280, 800],
	[1440, 900],
] as const;

afterEach(async () => {
	await page.viewport(1280, 800);
	window.history.replaceState(null, "", window.location.pathname);
});

describe("Bylines layout", () => {
	it.each(cases)("fits a %ipx column in %s without sideways scrolling", async (width, dir) => {
		const screen = await render(
			<div data-testid="column" dir={dir} style={{ width }}>
				<Page />
			</div>,
		);
		await expect.element(screen.getByText(fifty[0]!.displayName).first()).toBeInTheDocument();
		const column = screen.getByTestId("column").element();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(screens)(
		"shows 50 bylines and their page controls without scrolling the %ix%i window",
		async (width, height) => {
			await page.viewport(width, height);
			const screen = await render(
				<div style={{ padding: 16 }}>
					<Page />
				</div>,
			);
			// Phones show cards and wider screens a table; both hold the first byline.
			await expect.element(screen.getByText(fifty[0]!.displayName).first()).toBeInTheDocument();
			const next = screen.getByRole("button", { name: "Next page" });
			await expect.element(next).toBeVisible();
			expect(next.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(height);
			expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(height);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		},
	);
});
