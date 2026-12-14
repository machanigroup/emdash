import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../dist/styles.css";
import type { AllowedDomain } from "../../../src/lib/api";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../../utils/layout";
import { render } from "../../utils/render.js";

function domain(index: number): AllowedDomain {
	return {
		domain: `staff-${index}.regional-offices.a-very-long-subsidiary-name.example.com`,
		defaultRole: 30,
		roleName: "Author",
		enabled: index % 4 !== 0,
		createdAt: "2026-01-01T00:00:00.000Z",
	};
}

const sixty = Array.from({ length: 60 }, (_, index) => domain(index + 1));

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, ...props }: any) => <a {...props}>{children}</a>,
	};
});

vi.mock("../../../src/lib/api", async () => {
	const actual = await vi.importActual("../../../src/lib/api");
	return {
		...actual,
		fetchManifest: () =>
			Promise.resolve({
				authMode: "passkey",
				collections: {},
				plugins: {},
				version: "1",
				hash: "",
			}),
		fetchAllowedDomains: () => Promise.resolve(sixty),
		createAllowedDomain: vi.fn(),
		updateAllowedDomain: vi.fn(),
		deleteAllowedDomain: vi.fn(),
	};
});

const { AllowedDomainsSettings } =
	await import("../../../src/components/settings/AllowedDomainsSettings.js");

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

afterEach(async () => {
	await page.viewport(1280, 800);
});

describe("AllowedDomainsSettings layout", () => {
	it.each(cases)("fits a %ipx column in %s without sideways scrolling", async (width, dir) => {
		const screen = await render(
			<Toasty>
				<div data-testid="column" dir={dir} style={{ width }}>
					<AllowedDomainsSettings />
				</div>
			</Toasty>,
		);
		await expect.element(screen.getByText(sixty[0]!.domain).first()).toBeInTheDocument();
		const column = screen.getByTestId("column").element();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(["ltr", "rtl"] as const)(
		"shows domains 50 to a page with page controls in %s",
		async (dir) => {
			const screen = await render(
				<Toasty>
					<div dir={dir} style={{ width: 972, padding: 24 }}>
						<AllowedDomainsSettings />
					</div>
				</Toasty>,
			);
			await expect.element(screen.getByText(sixty[0]!.domain).first()).toBeVisible();
			const rows = screen.getByRole("table").element().querySelectorAll("tbody tr");
			expect(rows).toHaveLength(50);
			await expect.element(screen.getByRole("button", { name: "Next page" })).toBeVisible();
		},
	);
});
