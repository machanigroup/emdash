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
	api.fetchPeople.mockResolvedValue({ items: PEOPLE, canManageSessions: true });
	api.endPersonSessions.mockResolvedValue({ revoked: 1 });
});

describe("PeoplePage", () => {
	it("lists each person's organizations, roles, and last sign-in", async () => {
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await expect.element(screen.getByText("Ravi Kumar")).toBeInTheDocument();
		const azara = screen.getByRole("listitem").filter({ hasText: "Azara" });
		await expect.element(azara.getByText("Azara", { exact: true })).toBeInTheDocument();
		await expect.element(azara.getByText("Editor", { exact: true })).toBeInTheDocument();
		await expect.element(screen.getByText("Beach House: Author")).toBeInTheDocument();
		await expect.element(screen.getByText("Never signed in")).toBeInTheDocument();
		await expect.element(screen.getByText("Deployment Admin")).toBeInTheDocument();
	});

	it("searches, and signs a person out everywhere after confirming", async () => {
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await userEvent.fill(screen.getByLabelText("Search people"), "ravi");
		await screen.getByRole("button", { name: "Search" }).click();
		await vi.waitFor(() =>
			expect(api.fetchPeople).toHaveBeenLastCalledWith({ cursor: undefined, search: "ravi" }),
		);

		await screen.getByRole("button", { name: "Sign out everywhere" }).nth(1).click();
		await screen.getByRole("dialog").getByRole("button", { name: "Sign out everywhere" }).click();
		await vi.waitFor(() => expect(api.endPersonSessions).toHaveBeenCalledWith("u-ravi"));
	});

	it("hides signing out for organization Admins", async () => {
		api.fetchPeople.mockResolvedValue({ items: PEOPLE, canManageSessions: false });
		const screen = await render(
			<Toasty>
				<PeoplePage />
			</Toasty>,
		);
		await expect.element(screen.getByText("Ravi Kumar")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Sign out everywhere" }).elements()).toHaveLength(0);
	});
});
