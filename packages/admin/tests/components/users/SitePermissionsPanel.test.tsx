import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../dist/styles.css";
import { SitePermissionsPanel } from "../../../src/components/users/SitePermissionsPanel";
import { ApiResponseError, type OrganizationDetail } from "../../../src/lib/api";
import { FITS, layoutOverflow } from "../../utils/layout";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchOrganization: vi.fn(),
	fetchOrganizationCollections: vi.fn(),
	fetchAccessGrants: vi.fn(),
	grantAccess: vi.fn(),
	revokeAccess: vi.fn(),
	setSiteRole: vi.fn(),
	assignCustomRole: vi.fn(),
	unassignCustomRole: vi.fn(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
		<a className={className} href="#organization">
			{children}
		</a>
	),
}));

const longName = "Priya Venkataramana Subramanian";

/** Picks an option of the open select with a DOM click; a pointer click on it waits forever inside the side panel. */
async function choose(name: string) {
	const option = page.getByRole("option", { name, exact: true });
	await expect.element(option).toBeVisible();
	(option.element() as HTMLElement).click();
}

function organization(overrides: Partial<OrganizationDetail> = {}): OrganizationDetail {
	return {
		id: "org-1",
		slug: "svasa",
		name: "Svasa Group",
		viewerRole: 50,
		canManageMembers: true,
		canManageSites: true,
		sites: [
			{
				id: "site-a",
				orgId: "org-1",
				slug: "homes",
				name: "Svasa Homes",
				databaseRef: "default",
				storageRef: null,
				status: "active",
				hostnames: [],
				primaryHostname: null,
				url: null,
			},
		],
		members: [
			{ userId: "u-1", email: "priya@example.com", name: longName, role: 30, siteRoles: [] },
		],
		invites: [],
		teams: [],
		roles: [
			{
				id: "role-1",
				orgId: "org-1",
				slug: "careers-editor",
				name: "Careers editor",
				description: null,
				grants: [],
				media: "none",
				settings: "none",
				assignments: [],
			},
		],
		resourceAccess: true,
		...overrides,
	};
}

async function openPanel(org = organization()) {
	api.fetchOrganization.mockResolvedValue(org);
	const screen = await render(
		<Toasty>
			<SitePermissionsPanel
				orgId="org-1"
				siteId="site-a"
				userId="u-1"
				userName={longName}
				onClose={() => {}}
			/>
		</Toasty>,
	);
	await expect.element(screen.getByRole("heading", { name: "Role on this site" })).toBeVisible();
	return screen;
}

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchOrganizationCollections.mockResolvedValue([
		{ slug: "careers", label: "Careers", siteIds: ["site-a"] },
	]);
	api.fetchAccessGrants.mockResolvedValue({
		items: [
			{
				object: "collection:site-a/careers",
				relation: "editor",
				subject: "user:u-1",
				siteId: "site-a",
				createdBy: null,
				createdAt: "2026-12-01T00:00:00.000Z",
			},
			{
				object: "site:site-a",
				relation: "viewer",
				subject: "user:someone-else",
				siteId: "site-a",
				createdBy: null,
				createdAt: "2026-12-01T00:00:00.000Z",
			},
		],
	});
	api.setSiteRole.mockResolvedValue(undefined);
	api.assignCustomRole.mockResolvedValue(undefined);
	api.grantAccess.mockResolvedValue({ grant: {}, created: true });
});

describe("SitePermissionsPanel", () => {
	it("changes the person's role on this site and back to their organization role", async () => {
		const screen = await openPanel();
		await screen.getByRole("combobox", { name: "Role on Svasa Homes" }).click();
		await choose("Editor");
		await vi.waitFor(() => expect(api.setSiteRole).toHaveBeenCalledWith("site-a", "u-1", 40));

		api.fetchOrganization.mockResolvedValue(
			organization({
				members: [
					{
						userId: "u-1",
						email: "priya@example.com",
						name: longName,
						role: 30,
						siteRoles: [{ siteId: "site-a", role: 40 }],
					},
				],
			}),
		);
		await expect
			.element(screen.getByRole("combobox", { name: "Role on Svasa Homes" }))
			.toHaveTextContent("Editor");
		await screen.getByRole("combobox", { name: "Role on Svasa Homes" }).click();
		await choose("Organization role (Author)");
		await vi.waitFor(() => expect(api.setSiteRole).toHaveBeenLastCalledWith("site-a", "u-1", null));
	});

	it("takes this site away with No access", async () => {
		const screen = await openPanel();
		await screen.getByRole("combobox", { name: "Role on Svasa Homes" }).click();
		await choose("No access");
		await vi.waitFor(() => expect(api.setSiteRole).toHaveBeenCalledWith("site-a", "u-1", 0));
	});

	it("doesn't offer No access for a Company admin", async () => {
		const screen = await openPanel(
			organization({
				members: [
					{ userId: "u-1", email: "priya@example.com", name: longName, role: 50, siteRoles: [] },
				],
			}),
		);
		await screen.getByRole("combobox", { name: "Role on Svasa Homes" }).click();
		await expect.element(page.getByRole("option", { name: "Editor", exact: true })).toBeVisible();
		expect(page.getByRole("option", { name: "No access", exact: true }).query()).toBeNull();
	});

	it("gives a custom role on this site", async () => {
		const screen = await openPanel();
		await expect.element(screen.getByText("No custom roles here.")).toBeVisible();
		await screen.getByRole("combobox", { name: "Give a role" }).click();
		await choose("Careers editor");
		await screen.getByRole("button", { name: "Give role" }).click();
		await vi.waitFor(() =>
			expect(api.assignCustomRole).toHaveBeenCalledWith("org-1", "role-1", {
				siteId: "site-a",
				userId: "u-1",
			}),
		);
	});

	it("lists only this person's grants and asks for a recent sign-in before granting", async () => {
		const screen = await openPanel();
		const grants = screen.getByRole("list", { name: "Resource access" });
		await expect.element(grants).toHaveTextContent("Can edit");
		await expect.element(grants).toHaveTextContent("Careers");
		expect(grants.element().querySelectorAll("li")).toHaveLength(1);

		api.grantAccess.mockRejectedValueOnce(
			new ApiResponseError(403, "REAUTHENTICATION_REQUIRED", "Sign in again"),
		);
		await screen.getByRole("button", { name: "Grant access" }).click();
		await expect.element(page.getByRole("heading", { name: "Confirm it's you" })).toBeVisible();
		expect(api.grantAccess).toHaveBeenCalledWith("org-1", {
			object: "site:site-a",
			relation: "editor",
			subject: "user:u-1",
		});
	});

	it("shows permissions read-only to someone who can't manage members", async () => {
		const screen = await openPanel(organization({ canManageMembers: false }));
		await expect
			.element(screen.getByText("Only the organization's admins can change permissions."))
			.toBeVisible();
		await expect
			.element(screen.getByRole("combobox", { name: "Role on Svasa Homes" }))
			.toBeDisabled();
		expect(screen.getByRole("button", { name: "Give role" }).elements()).toHaveLength(0);
		expect(screen.getByRole("button", { name: "Grant access" }).elements()).toHaveLength(0);
	});

	it.each([
		[375, 667],
		[768, 1024],
		[1280, 800],
		[1440, 900],
	])("fits a %ix%i screen with 40px targets", async (width, height) => {
		await page.viewport(width, height);
		const screen = await openPanel();
		await expect.element(screen.getByRole("list", { name: "Resource access" })).toBeVisible();
		const panel = screen.getByRole("dialog").element();
		expect(layoutOverflow(panel)).toEqual(FITS);
		for (const name of ["Grant access", "Give role", "Remove Can edit on Careers"]) {
			const box = screen.getByRole("button", { name }).element().getBoundingClientRect();
			expect(box.height, name).toBeGreaterThanOrEqual(40);
		}
	});
});
