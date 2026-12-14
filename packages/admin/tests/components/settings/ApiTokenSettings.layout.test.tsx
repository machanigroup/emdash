import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../dist/styles.css";
import type { ApiTokenInfo } from "../../../src/lib/api/api-tokens.js";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../../utils/layout";
import { render } from "../../utils/render.js";

const longName = "Deploy pipeline for the spring launch landing pages and their previews";

function token(index: number): ApiTokenInfo {
	return {
		id: `token-${index}`,
		name: `${longName} ${index}`,
		prefix: `ec_pat_${String(index).padStart(4, "0")}`,
		scopes: ["content:read", "content:write", "media:read", "media:write", "schema:read"],
		userId: "user-1",
		expiresAt: index % 2 === 0 ? "2027-01-01T00:00:00.000Z" : null,
		lastUsedAt: index % 3 === 0 ? "2026-11-01T00:00:00.000Z" : null,
		createdAt: "2026-08-10T00:00:00.000Z",
	};
}

const sixty = Array.from({ length: 60 }, (_, index) => token(index + 1));

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, ...props }: any) => (
			<a href={to} {...props}>
				{children}
			</a>
		),
	};
});

vi.mock("../../../src/lib/api/api-tokens.js", async () => {
	const actual = await vi.importActual("../../../src/lib/api/api-tokens.js");
	return {
		...actual,
		fetchApiTokens: () => Promise.resolve(sixty),
		createApiToken: vi.fn(),
		revokeApiToken: vi.fn(),
		fetchDeploymentTokens: () => Promise.resolve([]),
		createDeploymentToken: vi.fn(),
	};
});

vi.mock("../../../src/lib/api/index.js", async () => {
	const actual = await vi.importActual("../../../src/lib/api/index.js");
	return {
		...actual,
		fetchManifest: () => Promise.resolve({ collections: {}, plugins: {} }),
		fetchAuthMode: () => Promise.resolve({ authMode: "passkey" }),
	};
});

vi.mock("../../../src/lib/api/plugins.js", async () => {
	const actual = await vi.importActual("../../../src/lib/api/plugins.js");
	return { ...actual, fetchPlugins: () => Promise.resolve([]) };
});

const { ApiTokenSettings } = await import("../../../src/components/settings/ApiTokenSettings.js");

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

afterEach(async () => {
	await page.viewport(1280, 800);
});

describe("ApiTokenSettings layout", () => {
	it.each(cases)("fits a %ipx column in %s without sideways scrolling", async (width, dir) => {
		const screen = await render(
			<Toasty>
				<div data-testid="column" dir={dir} style={{ width }}>
					<ApiTokenSettings />
				</div>
			</Toasty>,
		);
		await expect.element(screen.getByText(sixty[0]!.name).first()).toBeInTheDocument();
		const column = screen.getByTestId("column").element();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(["ltr", "rtl"] as const)(
		"shows tokens 50 to a page with page controls in %s",
		async (dir) => {
			const screen = await render(
				<Toasty>
					<div dir={dir} style={{ width: 972, padding: 24 }}>
						<ApiTokenSettings />
					</div>
				</Toasty>,
			);
			await expect.element(screen.getByText(sixty[0]!.name).first()).toBeVisible();
			const rows = screen.getByRole("table").element().querySelectorAll("tbody tr");
			expect(rows).toHaveLength(50);
			await expect.element(screen.getByRole("button", { name: "Next page" })).toBeVisible();
		},
	);
});
