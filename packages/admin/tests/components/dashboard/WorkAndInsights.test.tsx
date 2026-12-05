import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { render } from "../../utils/render.tsx";

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, params, search, ...props }: any) => {
			const path = String(to)
				.replace("$collection", params?.collection ?? "")
				.replace("$id", params?.id ?? "");
			const query = new URLSearchParams(
				Object.entries(search ?? {}).filter(([, value]) => value !== undefined) as [
					string,
					string,
				][],
			).toString();
			return (
				<a href={query ? `${path}?${query}` : path} {...props}>
					{children}
				</a>
			);
		},
	};
});

const weeks = Array.from({ length: 12 }, (_, index) => ({
	weekStart: new Date(Date.UTC(2026, 8, 14 + index * 7)).toISOString().slice(0, 10),
	count: index === 11 ? 4 : index === 10 ? 2 : 0,
}));

vi.mock("../../../src/lib/api/client", async () => {
	const actual = await vi.importActual<typeof import("../../../src/lib/api/client")>(
		"../../../src/lib/api/client",
	);
	const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
	return {
		...actual,
		apiFetch: vi.fn(async (url: string) => {
			if (url.includes("/dashboard/insights")) {
				return json({
					generatedAt: "2026-12-05T09:00:00.000Z",
					staleDrafts: {
						total: 3,
						items: [
							{
								collection: "posts",
								collectionLabel: "Posts",
								id: "e-1",
								title: "Winter offers",
								locale: null,
								at: "2026-11-01T00:00:00.000Z",
								owner: { id: "user-ada", name: "Ada", avatarUrl: null },
							},
						],
					},
					inReview: { total: 2, items: [] },
					publishedPerWeek: weeks,
					notUpdated: { total: 0, items: [] },
					scheduledThisWeek: { total: 1, items: [] },
					missingSeoDescription: {
						total: 5,
						byCollection: [{ collection: "posts", label: "Posts", count: 5 }],
					},
					imagesMissingAlt: 7,
				});
			}
			if (url.includes("/tasks/summary")) {
				return json({
					open: 3,
					overdue: 1,
					byAssignee: [
						{ person: { id: "user-ada", name: "Ada", avatarUrl: null }, open: 2, overdue: 1 },
						{ person: null, open: 1, overdue: 0 },
					],
				});
			}
			if (url.includes("/multisite/insights")) {
				return json({
					generatedAt: "2026-12-05T09:00:00.000Z",
					items: [
						{
							siteId: "s-1",
							siteName: "Tresa Motors",
							orgId: "o-1",
							orgName: "Tresa",
							counts: {
								staleDrafts: 3,
								inReview: 2,
								publishedLast12Weeks: 6,
								notUpdated: 0,
								scheduledThisWeek: 1,
								missingSeoDescription: 5,
								imagesMissingAlt: 7,
							},
						},
						{
							siteId: "s-2",
							siteName: "Svasa Homes",
							orgId: "o-2",
							orgName: "Svasa",
							counts: null,
						},
					],
				});
			}
			return json({});
		}),
	};
});

const { WorkAndInsights } = await import("../../../src/components/dashboard/WorkAndInsights");

const manifest = (multiSite: boolean) =>
	({
		collections: {},
		plugins: {},
		...(multiSite ? { multiSite: { siteId: "s-1", orgId: "o-1" } } : {}),
	}) as never;

describe("WorkAndInsights", () => {
	it("shows the site's insights with links to the entries and lists they count", async () => {
		const screen = await render(<WorkAndInsights manifest={manifest(false)} role={20} />);
		const insights = screen.getByTestId("content-insights");
		await expect.element(insights.getByText("Drafts idle for 14+ days").first()).toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: /Winter offers/ }))
			.toHaveAttribute("href", "/content/posts/e-1");
		await expect
			.element(screen.getByRole("link", { name: /In review/ }))
			.toHaveAttribute("href", "/reviews");
		await expect
			.element(screen.getByRole("link", { name: /Images without alt text/ }))
			.toHaveAttribute("href", "/media");
		await expect
			.element(screen.getByText("6 entries published in the last 12 weeks"))
			.toBeVisible();
		await expect
			.element(screen.getByRole("table", { name: "Entries published per week" }))
			.toBeInTheDocument();
		await expect.element(screen.getByTestId("company-insights")).not.toBeInTheDocument();
	});

	it("shows open tasks by person with overdue counts", async () => {
		const screen = await render(<WorkAndInsights manifest={manifest(false)} role={20} />);
		const card = screen.getByTestId("dashboard-tasks");
		await expect.element(card.getByText("3 open tasks")).toBeVisible();
		await expect.element(card.getByText("1 overdue").first()).toBeVisible();
		await expect.element(card.getByText("Unassigned")).toBeVisible();
	});

	it("compares companies on a multi-site deployment, saying which couldn't be read", async () => {
		const screen = await render(<WorkAndInsights manifest={manifest(true)} role={40} />);
		const table = screen.getByTestId("company-insights-table");
		await expect.element(table.getByText("Tresa Motors")).toBeVisible();
		await expect.element(table.getByText("Unavailable").first()).toBeVisible();
	});

	it("shows nothing to Subscribers", async () => {
		const screen = await render(<WorkAndInsights manifest={manifest(false)} role={10} />);
		await expect.element(screen.getByTestId("dashboard-work-insights")).not.toBeInTheDocument();
	});
});
