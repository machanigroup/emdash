import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { render } from "../../utils/render.tsx";

const state = vi.hoisted(() => ({
	multiSite: null as null | { siteId: string | null; orgId: string | null },
	search: {} as Record<string, unknown>,
	requests: [] as { url: string; method: string; body?: unknown }[],
	navigate: [] as unknown[],
	forMe: null as unknown,
}));

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		useSearch: () => state.search,
		useNavigate: () => (options: unknown) => {
			state.navigate.push(options);
		},
		Link: ({ children, to, params, search, ...props }: any) => {
			const path = String(to)
				.replace("$collection", params?.collection ?? "")
				.replace("$id", params?.id ?? "");
			const query = new URLSearchParams(search ?? {}).toString();
			return (
				<a href={query ? `${path}?${query}` : path} {...props}>
					{children}
				</a>
			);
		},
	};
});

const person = (id: string, name: string) => ({ id, name, avatarUrl: null });

function task(
	id: string,
	title: string,
	dueDate: string | null,
	overdue: boolean,
	entry?: unknown,
) {
	return {
		id,
		title,
		description: null,
		status: "open",
		dueDate,
		overdue,
		assignee: person("user-asha", "Asha"),
		createdBy: person("user-ravi", "Ravi"),
		completedBy: null,
		completedAt: null,
		entry: entry ?? null,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		can: { edit: true, delete: false },
	};
}

const EMPTY = { items: [], total: 0 };

function site(tasks: unknown[], extra: Record<string, unknown> = {}) {
	return {
		tasks: {
			items: tasks,
			total: tasks.length,
			overdue: tasks.filter((item: any) => item.overdue).length,
		},
		mentions: EMPTY,
		reviews: null,
		drafts: EMPTY,
		...extra,
	};
}

vi.mock("../../../src/lib/api/client", async () => {
	const actual = await vi.importActual<typeof import("../../../src/lib/api/client")>(
		"../../../src/lib/api/client",
	);
	const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
	return {
		...actual,
		fetchManifest: vi.fn(async () => ({
			collections: {},
			plugins: {},
			multiSite: state.multiSite,
		})),
		apiFetch: vi.fn(async (url: string, init?: RequestInit) => {
			state.requests.push({
				url,
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
			});
			if (url.includes("/multisite/for-me")) {
				return json({
					sites: [
						{
							site: { id: "s-tresa", name: "Tresa Motors", orgId: "o-1", orgName: "Tresa" },
							data: site([task("t-1", "Tresa hero", "2026-12-20", false)]),
						},
						{
							site: { id: "s-svasa", name: "Svasa Homes", orgId: "o-2", orgName: "Svasa" },
							data: site(
								[
									task("t-2", "Svasa brochure", "2026-12-01", true, {
										collection: "posts",
										collectionLabel: "Posts",
										id: "e-9",
										locale: null,
										title: "Brochure page",
									}),
								],
								{
									mentions: {
										items: [
											{
												id: "n-1",
												kind: "mention",
												actor: person("user-ravi", "Ravi"),
												collection: "posts",
												entryId: "e-9",
												threadId: "th-1",
												commentId: "c-1",
												subject: "Brochure page",
												excerpt: "Can you check this?",
												data: null,
												createdAt: "2026-12-04T00:00:00.000Z",
												readAt: null,
											},
										],
										total: 1,
									},
								},
							),
						},
					],
				});
			}
			if (url.includes("/for-me")) {
				return json(state.forMe ?? site([task("t-3", "Rewrite intro", null, false)]));
			}
			if (url.includes("/tasks/")) return json({ task: task("t-3", "Rewrite intro", null, false) });
			return json({});
		}),
	};
});

const { ForMePage } = await import("../../../src/components/tasks/ForMePage");

describe("ForMePage", () => {
	beforeEach(() => {
		state.multiSite = null;
		state.search = {};
		state.requests = [];
		state.navigate = [];
		state.forMe = null;
	});

	it("links the Reviews tab to the Needs my review page", async () => {
		state.search = { tab: "reviews" };
		state.forMe = site([], {
			reviews: {
				items: [
					{
						collection: "posts",
						entryId: "e-4",
						locale: null,
						title: "Quarterly results",
						submittedBy: person("user-wren", "Wren"),
						submittedAt: "2026-12-04T00:00:00.000Z",
						approvals: 1,
						required: 2,
					},
				],
				total: 1,
			},
		});
		const screen = await render(<ForMePage />);
		await expect
			.element(screen.getByRole("link", { name: /Quarterly results/ }))
			.toHaveAttribute("href", "/content/posts/e-4");
		await expect
			.element(screen.getByRole("link", { name: "Open Needs my review" }))
			.toHaveAttribute("href", "/reviews");
	});

	it("lists tasks from every site the person works on, overdue first, and opens other sites by switching to them", async () => {
		state.multiSite = { siteId: "s-tresa", orgId: "o-1" };
		const screen = await render(<ForMePage />);

		await expect.element(screen.getByText("Svasa brochure")).toBeVisible();
		const rows = screen.getByTestId("task-row").elements();
		expect(rows.map((row) => row.textContent)).toEqual([
			expect.stringContaining("Svasa brochure"),
			expect.stringContaining("Tresa hero"),
		]);
		expect(rows[0]!.textContent).toContain("Svasa Homes");
		expect(rows[1]!.textContent).not.toContain("Tresa Motors");
		await expect
			.element(screen.getByRole("link", { name: "Brochure page" }))
			.toHaveAttribute("href", "/_emdash/admin/content/posts/e-9?site=s-svasa");
		await expect
			.element(screen.getByRole("checkbox", { name: "Mark Svasa brochure done" }))
			.toBeDisabled();
		await expect.element(screen.getByText("1 overdue")).toBeVisible();
		expect(state.requests[0]?.url).toContain("/multisite/for-me");
	});

	it("shows unread mentions that open the thread on their site", async () => {
		state.multiSite = { siteId: "s-tresa", orgId: "o-1" };
		state.search = { tab: "mentions" };
		const screen = await render(<ForMePage />);
		const link = screen.getByRole("link", { name: /Ravi mentioned you on Brochure page/ });
		await expect
			.element(link)
			.toHaveAttribute("href", "/_emdash/admin/content/posts/e-9?site=s-svasa&thread=th-1");
	});

	it("closes a task on this site from its checkbox", async () => {
		const screen = await render(<ForMePage />);
		await screen.getByRole("checkbox", { name: "Mark Rewrite intro done" }).click();
		await vi.waitFor(() =>
			expect(state.requests).toContainEqual({
				url: "/_emdash/api/tasks/t-3",
				method: "PATCH",
				body: { status: "done" },
			}),
		);
		expect(state.requests[0]?.url).toContain("/_emdash/api/for-me?");
	});

	it("switches between open and done tasks through the URL", async () => {
		const screen = await render(<ForMePage />);
		await screen.getByRole("tab", { name: "Done" }).click();
		expect(state.navigate.at(-1)).toMatchObject({ to: "/for-me", search: { tasks: "done" } });
	});
});
