import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { AccessSection } from "../../../src/components/multisite/AccessSection";
import type { AccessGrant, OrganizationDetail } from "../../../src/lib/api";
import { ApiResponseError } from "../../../src/lib/api/client";
import { layoutOverflow } from "../../utils/layout";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchAuthMode: vi.fn(),
	fetchAccessGrants: vi.fn(),
	fetchOrganizationCollections: vi.fn(),
	grantAccess: vi.fn(),
	revokeAccess: vi.fn(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

const SCREENS = [
	[375, 667],
	[390, 844],
	[430, 932],
	[768, 1024],
	[1280, 800],
	[1440, 900],
] as const;

const org: OrganizationDetail = {
	id: "org-1",
	slug: "svasa",
	name: "Svasa",
	viewerRole: 50,
	canManageMembers: true,
	canManageSites: true,
	sites: [
		{
			id: "site-life",
			orgId: "org-1",
			slug: "life",
			name: "Svasa Life",
			databaseRef: "life",
			storageRef: null,
			status: "active",
			hostnames: ["svasalife.com"],
			primaryHostname: "svasalife.com",
			url: "https://svasalife.com",
		},
	],
	members: [
		{ userId: "u-priya", email: "priya@example.com", name: "Priya", role: 50, siteRoles: [] },
		{ userId: "u-ravi", email: "ravi@example.com", name: "Ravi", role: 10, siteRoles: [] },
	],
	teams: [{ id: "team-news", orgId: "org-1", slug: "news", name: "News", memberIds: ["u-ravi"] }],
	invites: [],
};

function grant(index: number): AccessGrant {
	return {
		object: index % 2 ? "collection:site-life/news" : `entry:site-life/posts/01E${index}`,
		relation: index % 2 ? "approver" : "editor",
		subject: index % 2 ? "team:team-news#member" : "user:u-ravi",
		siteId: "site-life",
		createdBy: "u-priya",
		createdAt: "2026-12-01T10:00:00.000Z",
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	window.localStorage.clear();
	api.fetchAccessGrants.mockImplementation(async (_orgId: string, query: { cursor?: string }) =>
		query.cursor
			? { items: [grant(99)] }
			: { items: Array.from({ length: 25 }, (_, index) => grant(index)), nextCursor: "p" },
	);
	api.fetchOrganizationCollections.mockResolvedValue([
		{ slug: "news", label: "News", siteIds: ["site-life"] },
		{ slug: "posts", label: "Posts", siteIds: ["site-life"] },
	]);
	api.grantAccess.mockResolvedValue({ grant: grant(0), created: true });
	api.revokeAccess.mockResolvedValue(undefined);
	api.fetchAuthMode.mockResolvedValue({ authMode: "passkey", providersOnly: false });
});

const signInAgain = () =>
	new ApiResponseError(
		403,
		"REAUTHENTICATION_REQUIRED",
		"Sign in again, with your passkey or your sign-in provider, to change resource access",
	);

async function renderInShell(width: number, height: number) {
	await page.viewport(width, height);
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	const screen = await render(
		<Toasty>
			<QueryClientProvider client={queryClient}>
				<div className="flex h-svh flex-col overflow-hidden">
					<header className="h-14 shrink-0 border-b border-kumo-line" />
					<main data-testid="main" className="flex-1 overflow-y-auto bg-kumo-elevated p-6">
						<AccessSection org={org} />
					</main>
				</div>
			</QueryClientProvider>
		</Toasty>,
	);
	await vi.waitFor(() =>
		expect(
			screen
				.getByText("News on Svasa Life", { exact: true })
				.elements()
				.some((element) => element.checkVisibility()),
		).toBe(true),
	);
	return { screen, main: screen.getByTestId("main").element() };
}

describe("AccessSection", () => {
	it("lists grants by person or team, access and resource", async () => {
		const { screen } = await renderInShell(1280, 800);
		await expect.element(screen.getByText("Team News").first()).toBeInTheDocument();
		await expect.element(screen.getByText("Can approve").first()).toBeInTheDocument();
		await expect
			.element(screen.getByText("Entry 01E0 in Posts on Svasa Life").first())
			.toBeInTheDocument();
		expect(api.fetchAccessGrants).toHaveBeenCalledWith("org-1", {
			siteId: undefined,
			cursor: undefined,
			limit: 25,
		});
	});

	it("pages with the server's cursor", async () => {
		const { screen } = await renderInShell(1280, 800);
		await userEvent.click(screen.getByRole("button", { name: "Next page" }));
		await vi.waitFor(() =>
			expect(api.fetchAccessGrants).toHaveBeenLastCalledWith("org-1", {
				siteId: undefined,
				cursor: "p",
				limit: 25,
			}),
		);
	});

	it("grants a person access to one entry", async () => {
		const { screen } = await renderInShell(1280, 800);
		await userEvent.click(screen.getByRole("button", { name: "Give extra access" }));
		const dialog = screen.getByRole("dialog", { name: "Give extra access" });
		await userEvent.click(dialog.getByRole("combobox", { name: "Who" }));
		await userEvent.click(screen.getByRole("option", { name: "Ravi" }));
		await userEvent.click(dialog.getByRole("combobox", { name: "Collection" }));
		await userEvent.click(screen.getByRole("option", { name: "Posts" }));
		await userEvent.fill(dialog.getByRole("textbox", { name: "Entry ID" }), "01JABC");
		await userEvent.click(dialog.getByRole("button", { name: "Give extra access" }));
		await vi.waitFor(() =>
			expect(api.grantAccess).toHaveBeenCalledWith("org-1", {
				object: "entry:site-life/posts/01JABC",
				relation: "editor",
				subject: "user:u-ravi",
			}),
		);
	});

	it("removes a grant after confirming", async () => {
		const { screen } = await renderInShell(1280, 800);
		await userEvent.click(
			screen.getByRole("button", { name: "Remove access for Team News" }).first(),
		);
		await userEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
		await vi.waitFor(() =>
			expect(api.revokeAccess).toHaveBeenCalledWith("org-1", {
				object: "collection:site-life/news",
				relation: "approver",
				subject: "team:team-news#member",
			}),
		);
	});

	it("asks for a fresh sign-in when granting needs one", async () => {
		api.grantAccess.mockRejectedValue(signInAgain());
		const { screen } = await renderInShell(1280, 800);
		await userEvent.click(screen.getByRole("button", { name: "Give extra access" }));
		const dialog = screen.getByRole("dialog", { name: "Give extra access" });
		await userEvent.click(dialog.getByRole("combobox", { name: "Who" }));
		await userEvent.click(screen.getByRole("option", { name: "Ravi" }));
		await userEvent.click(dialog.getByRole("button", { name: "Give extra access" }));
		await expect.element(screen.getByRole("dialog", { name: "Confirm it's you" })).toBeVisible();
		await expect
			.element(screen.getByText("Changing extra access needs a sign-in from the last 5 minutes."))
			.toBeVisible();
	});

	it("asks for a fresh sign-in when removing needs one", async () => {
		api.revokeAccess.mockRejectedValue(signInAgain());
		const { screen } = await renderInShell(1280, 800);
		await userEvent.click(
			screen.getByRole("button", { name: "Remove access for Team News" }).first(),
		);
		await userEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
		await expect.element(screen.getByRole("dialog", { name: "Confirm it's you" })).toBeVisible();
	});

	it.each(SCREENS)("at %ix%i the window never scrolls", async (width, height) => {
		const { main } = await renderInShell(width, height);
		const scroller = document.scrollingElement!;
		expect(scroller.scrollHeight).toBe(scroller.clientHeight);
		expect(scroller.scrollWidth).toBe(scroller.clientWidth);
		expect(main.scrollHeight).toBeLessThanOrEqual(main.clientHeight + 1);
		if (width < 768) {
			expect(layoutOverflow(main).scrolling).toEqual([]);
			expect(layoutOverflow(main).outside).toEqual([]);
		}
	});
});
