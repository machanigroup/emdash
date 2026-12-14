import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../dist/styles.css";
import { UsersPage } from "../../src/routes/users";
import { render } from "../utils/render";

const api = vi.hoisted(() => ({
	fetchManifest: vi.fn(),
	fetchUsers: vi.fn(),
	fetchOrganization: vi.fn(),
	fetchOrganizationCollections: vi.fn(),
	fetchAccessGrants: vi.fn(),
	fetchOrganizations: vi.fn(),
}));

vi.mock("../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../src/lib/api")),
	...api,
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({
		children,
		to,
		params,
		...props
	}: Record<string, unknown> & {
		children: React.ReactNode;
		to: string;
		params?: { orgId: string };
	}) => (
		<a href={params ? to.replace("$orgId", params.orgId) : to} {...props}>
			{children}
		</a>
	),
}));

const ravi = {
	id: "u-ravi",
	email: "ravi@example.com",
	name: "Ravi",
	avatarUrl: null,
	role: 40,
	emailVerified: true,
	disabled: false,
	createdAt: "2026-01-01T00:00:00Z",
	updatedAt: "2026-01-01T00:00:00Z",
	lastLogin: null,
	credentialCount: 0,
	oauthProviders: [],
};

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchUsers.mockResolvedValue({ items: [ravi] });
});

async function renderPage() {
	return render(
		<Toasty>
			<UsersPage />
		</Toasty>,
	);
}

describe("UsersPage on a site of a multi-site deployment", () => {
	const org = (canManageMembers: boolean) => ({
		id: "org-1",
		slug: "acme",
		name: "Acme",
		viewerRole: canManageMembers ? 50 : 40,
		canManageMembers,
		canManageSites: false,
		sites: [
			{
				id: "site-a",
				orgId: "org-1",
				slug: "a",
				name: "Acme Homes",
				databaseRef: "default",
				storageRef: null,
				status: "active",
				hostnames: [],
				primaryHostname: null,
				url: null,
			},
		],
		members: [
			{ userId: "u-ravi", email: "ravi@example.com", name: "Ravi", role: 30, siteRoles: [] },
		],
		invites: [],
	});

	it("gives a Site admin the site's people, their site permissions, and inviting to this site", async () => {
		api.fetchManifest.mockResolvedValue({ multiSite: { siteId: "site-a", orgId: "org-1" } });
		api.fetchOrganization.mockResolvedValue(org(false));
		const screen = await renderPage();

		await expect.element(screen.getByText("People are managed by the company")).toBeVisible();
		await expect.element(screen.getByText("Ravi", { exact: true })).toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Manage members" }))
			.toHaveAttribute("href", "/organizations/org-1");
		await expect.element(screen.getByRole("button", { name: "Invite User" })).toBeVisible();

		await screen.getByRole("button", { name: "Ravi" }).click();
		const panel = screen.getByRole("dialog", { name: "Ravi's permissions" });
		await expect
			.element(panel.getByRole("combobox", { name: "Role on Acme Homes" }))
			.toBeInTheDocument();
		expect(api.fetchOrganization).toHaveBeenCalledWith("org-1");
	});

	it("gives a Company admin the company's Users page", async () => {
		api.fetchManifest.mockResolvedValue({ multiSite: { siteId: "site-a", orgId: "org-1" } });
		api.fetchOrganization.mockResolvedValue(org(true));
		api.fetchOrganizations.mockResolvedValue({
			items: [{ id: "org-1", name: "Acme" }],
			canCreate: false,
		});
		const screen = await renderPage();

		await expect.element(screen.getByRole("button", { name: "Invite people" })).toBeVisible();
		await expect.element(screen.getByRole("tab", { name: /People/ })).toBeVisible();
		await expect.element(screen.getByRole("button", { name: "Ravi", exact: true })).toBeVisible();
		expect(screen.getByText("People are managed by the company").query()).toBeNull();
	});

	it("keeps invitations and editing for a single-site deployment", async () => {
		api.fetchManifest.mockResolvedValue({});
		const screen = await renderPage();

		await expect.element(screen.getByRole("button", { name: "Invite User" })).toBeVisible();
		await expect.element(screen.getByRole("button", { name: "Ravi" })).toBeVisible();
		expect(screen.getByText("People are managed by the company").query()).toBeNull();
	});
});
