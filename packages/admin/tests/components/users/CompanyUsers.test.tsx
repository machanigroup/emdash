import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { CompanyUsers } from "../../../src/components/users/CompanyUsers";
import type { OrganizationDetail } from "../../../src/lib/api";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchOrganization: vi.fn(),
	fetchOrganizations: vi.fn(),
	fetchAccessGrants: vi.fn(),
	updateMemberRole: vi.fn(),
	setSiteRole: vi.fn(),
	removeMember: vi.fn(),
	revokeAccess: vi.fn(),
	addTeamMember: vi.fn(),
	removeTeamMember: vi.fn(),
	cancelInvite: vi.fn(),
	resendInvite: vi.fn(),
}));
const invitations = vi.hoisted(() => ({ fetchRoleCatalogue: vi.fn(), putInvitation: vi.fn() }));
const url = vi.hoisted(() => ({ params: {} as Record<string, string | null> }));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));
vi.mock("../../../src/lib/api/invitations.js", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/invitations.js")),
	...invitations,
}));
vi.mock("../../../src/lib/list-url-state.js", async () => ({
	...(await vi.importActual<object>("../../../src/lib/list-url-state.js")),
	useListUrlState: () => ({
		get: (key: string) => url.params[key] ?? undefined,
		set: (patch: Record<string, string | null>) => Object.assign(url.params, patch),
	}),
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const CATALOGUE = [
	["viewer", "Viewer", 10],
	["contributor", "Contributor", 20],
	["author", "Author", 30],
	["editor", "Editor", 40],
	["site_admin", "Site admin", 50],
	["company_admin", "Company admin", 50],
	["group_admin", "Group admin", 50],
].map(([key, name, emdashRole]) => ({
	key,
	name,
	description: `What a ${String(name)} does.`,
	emdashRole,
	emdashRoleName: name,
	scopes: ["site"],
	grantable: key !== "group_admin",
}));

function organization(overrides: Partial<OrganizationDetail> = {}): OrganizationDetail {
	const site = (id: string, name: string) => ({
		id,
		orgId: "org-1",
		slug: id,
		name,
		databaseRef: "default",
		storageRef: null,
		status: "active" as const,
		hostnames: [],
		primaryHostname: null,
		url: null,
	});
	return {
		id: "org-1",
		slug: "svasa",
		name: "Svasa Group",
		viewerRole: 50,
		canManageMembers: true,
		canManageSites: true,
		sites: [site("site-a", "Svasa Homes"), site("site-b", "Regalium")],
		members: [
			{
				userId: "u-1",
				email: "kavya@example.com",
				name: "Kavya Iyer",
				role: 30,
				lastLoginAt: null,
				siteRoles: [{ siteId: "site-b", role: 0 }],
			},
			{ userId: "u-2", email: "arjun@example.com", name: "Arjun Mehta", role: 50, siteRoles: [] },
		],
		invites: [
			{
				email: "new.hire@example.com",
				role: 20,
				createdAt: "2026-12-01T00:00:00.000Z",
				expiresAt: "2026-12-08T00:00:00.000Z",
				expired: false,
			},
		],
		teams: [{ id: "team-1", orgId: "org-1", slug: "brand", name: "Brand", memberIds: ["u-1"] }],
		roles: [],
		resourceAccess: false,
		...overrides,
	};
}

async function open(org = organization()) {
	api.fetchOrganization.mockResolvedValue(org);
	const screen = await render(
		<Toasty>
			<CompanyUsers orgId="org-1" siteId="site-a" />
		</Toasty>,
	);
	await expect.element(screen.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
	return screen;
}

/** Picks an option of an open select or menu with a DOM click. */
async function choose(name: string | RegExp, role: "option" | "menuitemradio" = "option") {
	const option = page.getByRole(role, { name });
	await expect.element(option.first()).toBeVisible();
	(option.first().element() as HTMLElement).click();
}

beforeEach(() => {
	vi.clearAllMocks();
	url.params = {};
	api.fetchOrganizations.mockResolvedValue({
		items: [{ id: "org-1", name: "Svasa Group" }],
		canCreate: false,
	});
	api.fetchAccessGrants.mockResolvedValue({ items: [] });
	api.updateMemberRole.mockResolvedValue(undefined);
	api.setSiteRole.mockResolvedValue(undefined);
	invitations.fetchRoleCatalogue.mockResolvedValue(CATALOGUE);
});

describe("CompanyUsers", () => {
	it("lists people with plain role names and the sites they can open", async () => {
		const screen = await open();
		const kavya = screen.getByRole("row", { name: /Kavya Iyer/ });
		await expect.element(kavya).toHaveTextContent("Author");
		await expect.element(kavya).toHaveTextContent("Svasa Homes");
		expect(kavya.element().textContent).not.toContain("Regalium");
		await expect
			.element(screen.getByRole("row", { name: /Arjun Mehta/ }))
			.toHaveTextContent("Company admin");
		expect(screen.getByRole("combobox", { name: "Company" }).query()).toBeNull();
	});

	it("changes a role from the badge", async () => {
		const screen = await open();
		const badge = screen.getByRole("button", { name: "Role of Kavya Iyer" });
		await expect.element(badge.last()).toBeInTheDocument();
		const visible = badge
			.elements()
			.find((element) => element.getBoundingClientRect().width > 0) as HTMLElement;
		await userEvent.click(visible);
		await choose(/^Editor/, "menuitemradio");
		await vi.waitFor(() => expect(api.updateMemberRole).toHaveBeenCalledWith("org-1", "u-1", 40));
	});

	it("sets No access on one site from the side panel, never for a Company admin", async () => {
		const screen = await open();
		await screen.getByRole("button", { name: "Kavya Iyer", exact: true }).click();
		const panel = page.getByRole("dialog", { name: "Kavya Iyer" });
		await expect.element(panel.getByRole("radio", { name: /Author/ })).toBeChecked();
		await panel.getByRole("combobox", { name: "Role on Svasa Homes" }).click();
		await choose("No access");
		await vi.waitFor(() => expect(api.setSiteRole).toHaveBeenCalledWith("site-a", "u-1", 0));
		await panel.getByRole("button", { name: "Close" }).click();

		await screen.getByRole("button", { name: "Arjun Mehta", exact: true }).click();
		const admin = page.getByRole("dialog", { name: "Arjun Mehta" });
		await admin.getByRole("combobox", { name: "Role on Svasa Homes" }).click();
		await expect.element(page.getByRole("option", { name: /Same as role/ })).toBeVisible();
		expect(page.getByRole("option", { name: "No access" }).query()).toBeNull();
	});

	it("invites people with a role and the sites they get, and offers the link when no email went out", async () => {
		invitations.putInvitation.mockImplementation(async (email: string) => ({
			email,
			orgId: "org-1",
			state: "pending",
			userId: null,
			role: "author",
			emdashRole: 30,
			sites: [],
			teamIds: [],
			expiresAt: null,
			emailDelivery: "not_sent",
			inviteUrl: "https://admin.example.com/invite/x",
			etag: '"x"',
		}));
		const screen = await open();
		await screen.getByRole("button", { name: "Invite people" }).click();
		const dialog = page.getByRole("dialog", { name: "Invite people" });
		await userEvent.fill(
			dialog.getByRole("textbox", { name: "Email addresses" }),
			"a@example.com, b@example.com",
		);
		await dialog.getByRole("button", { name: "Regalium" }).click();
		await dialog.getByRole("button", { name: "Send 2 invitations" }).click();
		await vi.waitFor(() => expect(invitations.putInvitation).toHaveBeenCalledTimes(2));
		expect(invitations.putInvitation).toHaveBeenCalledWith("a@example.com", {
			orgId: "org-1",
			role: "author",
			sites: [
				{ siteId: "site-a", role: null },
				{ siteId: "site-b", role: "no_access" },
			],
		});
		await expect.element(dialog.getByRole("button", { name: "Copy link" }).first()).toBeVisible();
	});

	it("shows pending invitations and the role catalogue in their tabs", async () => {
		url.params = { tab: "invitations" };
		const screen = await open();
		await expect.element(screen.getByText("new.hire@example.com")).toBeVisible();
		await expect
			.element(screen.getByRole("row", { name: /new.hire/ }))
			.toHaveTextContent("Contributor");
		url.params = { tab: "roles" };
	});

	it("gives Group admins a Company filter", async () => {
		api.fetchOrganizations.mockResolvedValue({
			items: [
				{ id: "org-1", name: "Svasa Group" },
				{ id: "org-2", name: "Azara" },
			],
			canCreate: true,
		});
		const screen = await open();
		await expect.element(screen.getByRole("combobox", { name: "Company" })).toBeVisible();
	});
});
