import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import type { PluginInfo } from "../../src/lib/api";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render.tsx";

vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({
		children,
		className,
		title,
		"aria-label": label,
	}: {
		children: React.ReactNode;
		className?: string;
		title?: string;
		"aria-label"?: string;
	}) => (
		<a className={className} title={title} aria-label={label}>
			{children}
		</a>
	),
	useNavigate: () => vi.fn(),
}));

const plugin = (overrides: Partial<PluginInfo>): PluginInfo => ({
	id: "audit-log",
	name: "Audit Log",
	version: "0.2.5",
	enabled: true,
	status: "active",
	capabilities: ["content:read", "content:write", "media:read", "users:read"],
	hasAdminPages: true,
	hasDashboardWidgets: true,
	hasHooks: true,
	hasSettings: true,
	description:
		"Tracks who changed what: content saves, publishing, scheduling, deletions and media uploads.",
	...overrides,
});

vi.mock("../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../src/lib/api")),
	fetchPlugins: async () => [
		plugin({}),
		plugin({
			id: "emdash-forms",
			name: "Forms",
			version: "0.2.15",
			enabled: false,
			status: "inactive",
		}),
	],
}));
vi.mock("../../src/lib/api/marketplace", async () => ({
	...(await vi.importActual<object>("../../src/lib/api/marketplace")),
	checkPluginUpdates: async () => [],
}));
vi.mock("../../src/lib/api/current-user.js", () => ({
	useCurrentUser: () => ({
		data: { id: "user-1", email: "user@example.com", role: 50 },
		isLoading: false,
	}),
}));

const { PluginManager } = await import("../../src/components/PluginManager");

function renderManager(width: number) {
	const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={queryClient}>
			<Toasty>
				<div data-testid="column" style={{ width }}>
					<PluginManager />
				</div>
			</Toasty>
		</QueryClientProvider>,
	);
}

describe("PluginManager rows", () => {
	it("line up their toggles whether or not a plugin has settings and pages", async () => {
		await page.viewport(1280, 800);
		const screen = await renderManager(972);
		await expect.element(screen.getByText("Forms")).toBeVisible();
		const [enabled, disabled] = screen.getByRole("switch").elements();
		expect(enabled!.getBoundingClientRect().left).toBeCloseTo(
			disabled!.getBoundingClientRect().left,
			0,
		);
		const settings = screen.container.querySelector('[aria-label="Settings"]');
		expect(settings?.getAttribute("title")).toBe("Settings");
	});

	it("keep the toggle on the title row on phones and move the links into the details", async () => {
		await page.viewport(375, 667);
		const screen = await renderManager(343);
		await expect.element(screen.getByText("Audit Log")).toBeVisible();
		const name = screen.getByRole("heading", { name: "Audit Log" }).element();
		const toggle = screen.getByRole("switch").elements()[0]!;
		const nameBox = name.getBoundingClientRect();
		const toggleBox = toggle.getBoundingClientRect();
		expect(toggleBox.top).toBeLessThan(nameBox.bottom + 40);
		const settings = screen.container.querySelector('[aria-label="Settings"]')!;
		expect(settings.checkVisibility()).toBe(false);
		await page.viewport(1280, 800);
	});
});

describe("PluginManager fits the admin's main column", () => {
	it.each(
		MAIN_COLUMN_WIDTHS.flatMap((width) =>
			(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
		),
	)("at %ipx (%s)", async (width, dir) => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const screen = await render(
			<QueryClientProvider client={queryClient}>
				<Toasty>
					<div data-testid="column" dir={dir} style={{ width }}>
						<PluginManager />
					</div>
				</Toasty>
			</QueryClientProvider>,
		);
		await expect.element(screen.getByText("Audit Log")).toBeVisible();
		expect(layoutOverflow(screen.getByTestId("column").element())).toEqual(FITS);
	});
});
