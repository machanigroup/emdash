import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { PeoplePage } from "../../../src/components/multisite/PeoplePage";
import type { PersonSummary } from "../../../src/lib/api";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({ fetchPeople: vi.fn(), endPersonSessions: vi.fn() }));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
		<a className={className}>{children}</a>
	),
}));

export const PEOPLE: PersonSummary[] = [
	{
		userId: "u-asha",
		email: "asha@machanigroup.com",
		name: "Asha Rao",
		deploymentRole: 50,
		disabled: false,
		lastLoginAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
		activeSessions: 2,
		organizations: [{ orgId: "o-mg", orgName: "Machani Group", role: 50, siteRoles: [] }],
	},
	{
		userId: "u-ravi",
		email: "ravi@azara.example",
		name: "Ravi Kumar",
		deploymentRole: 10,
		disabled: false,
		lastLoginAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
		activeSessions: 1,
		organizations: [
			{
				orgId: "o-azara",
				orgName: "Azara",
				role: 40,
				siteRoles: [{ siteId: "s-beach", siteName: "Beach House", role: 30 }],
			},
			{ orgId: "o-svasa", orgName: "Svasa Homes", role: 30, siteRoles: [] },
		],
	},
	{
		userId: "u-new",
		email: "new.editor@example.com",
		name: null,
		deploymentRole: 10,
		disabled: false,
		lastLoginAt: null,
		activeSessions: 0,
		organizations: [{ orgId: "o-svasa", orgName: "Svasa Homes", role: 40, siteRoles: [] }],
	},
];

beforeEach(() => {
	vi.clearAllMocks();
	window.history.replaceState(null, "", "/");
	api.fetchPeople.mockResolvedValue({ items: PEOPLE, canManageSessions: true });
	api.endPersonSessions.mockResolvedValue({ revoked: 1 });
});

describe("PeoplePage", () => {
	it("shows one line per person and their organizations and roles in a side panel", async () => {
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		const ravi = screen.getByRole("row", { name: /Ravi Kumar/ });
		await expect.element(ravi).toHaveTextContent("Azara (Editor), Svasa Homes (Author)");
		await expect
			.element(screen.getByRole("row", { name: /new\.editor/ }))
			.toHaveTextContent("Never");
		await expect.element(screen.getByText("Deployment Admin").first()).toBeVisible();

		await screen.getByRole("button", { name: "Show Ravi Kumar" }).click();
		const panel = screen.getByRole("dialog", { name: "Ravi Kumar" });
		await expect.element(panel.getByText("Beach House: Author")).toBeVisible();
		expect(new URLSearchParams(window.location.search).get("person")).toBe("u-ravi");
	});

	it("keeps the search in the address and asks for 50 people a page", async () => {
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await userEvent.fill(screen.getByLabelText("Search people"), "ravi");
		await screen.getByRole("button", { name: "Search" }).click();
		await vi.waitFor(() =>
			expect(api.fetchPeople).toHaveBeenLastCalledWith(
				{ cursor: undefined, limit: 50, search: "ravi" },
				{ signal: expect.any(AbortSignal) },
			),
		);
		expect(new URLSearchParams(window.location.search).get("q")).toBe("ravi");
	});

	it("pages with the server's cursor, and back again", async () => {
		api.fetchPeople.mockImplementation(async ({ cursor }: { cursor?: string }) =>
			cursor
				? { items: [PEOPLE[2]], canManageSessions: true }
				: { items: PEOPLE.slice(0, 2), nextCursor: "c2", canManageSessions: true },
		);
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await expect.element(screen.getByText("1–2")).toBeVisible();
		await screen.getByRole("button", { name: "Next page" }).click();
		await expect.element(screen.getByText("51–51")).toBeVisible();
		expect(new URLSearchParams(window.location.search).get("cursor")).toBe("c2");
		await screen.getByRole("button", { name: "Previous page" }).click();
		await expect.element(screen.getByText("1–2")).toBeVisible();
		expect(window.location.search).toBe("");
	});

	it("signs a person out everywhere from their panel after confirming", async () => {
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await screen.getByRole("button", { name: "Show Ravi Kumar" }).click();
		await screen
			.getByRole("dialog", { name: "Ravi Kumar" })
			.getByRole("button", { name: "Sign out everywhere" })
			.click();
		const confirm = screen.getByRole("dialog").filter({ hasText: "Sign out everywhere?" });
		await confirm.getByRole("button", { name: "Sign out everywhere" }).click();
		await vi.waitFor(() => expect(api.endPersonSessions).toHaveBeenCalledWith("u-ravi"));
	});

	it("hides signing out for organization Admins", async () => {
		api.fetchPeople.mockResolvedValue({ items: PEOPLE, canManageSessions: false });
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await screen.getByRole("button", { name: "Show Ravi Kumar" }).click();
		await expect.element(screen.getByRole("dialog", { name: "Ravi Kumar" })).toBeVisible();
		expect(screen.getByRole("button", { name: "Sign out everywhere" }).elements()).toHaveLength(0);
	});
});
