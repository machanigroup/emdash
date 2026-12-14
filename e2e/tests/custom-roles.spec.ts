/**
 * Custom roles on an organization's page.
 *
 * The e2e fixture is a single-site deployment, so the organization API is
 * answered here; the server side of custom roles has its own integration
 * tests. This covers the role form: a row of actions per collection, presets,
 * media and settings, and giving the role to a member on one site.
 */

import type { Route } from "@playwright/test";

import { test, expect } from "../fixtures";

const ORG_ID = "org-svasa";
const ORG_API = new RegExp(`/_emdash/api/multisite/orgs/${ORG_ID}$`);
const COLLECTIONS_API = new RegExp(`/_emdash/api/multisite/orgs/${ORG_ID}/collections$`);
const ROLES_API = new RegExp(`/_emdash/api/multisite/orgs/${ORG_ID}/roles$`);
const ASSIGN_API = new RegExp(`/_emdash/api/multisite/orgs/${ORG_ID}/roles/[^/]+/assignments$`);

interface Role {
	id: string;
	orgId: string;
	slug: string;
	name: string;
	description: string | null;
	grants: Array<{ collection: string; actions: string[] }>;
	media: string;
	settings: string;
	assignments: Array<{
		id: string;
		roleId: string;
		siteId: string | null;
		userId: string | null;
		teamId: string | null;
	}>;
}

function json(route: Route, data: unknown, status = 200) {
	return route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ data }) });
}

test.describe("Custom roles", () => {
	test.beforeEach(async ({ admin }) => {
		await admin.devBypassAuth();
	});

	test("builds a role per collection and gives it to a member on one site", async ({
		admin,
		page,
	}) => {
		const roles: Role[] = [];
		let created: Record<string, unknown> | null = null;
		let assigned: Record<string, unknown> | null = null;

		await page.route(ORG_API, (route) =>
			json(route, {
				id: ORG_ID,
				slug: "svasa",
				name: "Svasa",
				viewerRole: 50,
				canManageMembers: true,
				canManageSites: false,
				contentLocales: null,
				sites: [
					{
						id: "site-homes",
						orgId: ORG_ID,
						slug: "homes",
						name: "Svasa Homes",
						databaseRef: "default",
						storageRef: null,
						status: "active",
						hostnames: ["homes.example.com"],
						primaryHostname: "homes.example.com",
						url: "https://homes.example.com",
					},
				],
				members: [
					{ userId: "user-hr", email: "hr@example.com", name: "Hema", role: 20, siteRoles: [] },
				],
				invites: [],
				teams: [],
				roles,
				inviteEmail: false,
			}),
		);
		await page.route(COLLECTIONS_API, (route) =>
			json(route, {
				items: [
					{ slug: "careers", label: "Careers", siteIds: ["site-homes"] },
					{ slug: "stories", label: "Stories", siteIds: ["site-homes"] },
				],
			}),
		);
		await page.route(ROLES_API, async (route) => {
			if (route.request().method() !== "POST") return route.fallback();
			created = route.request().postDataJSON() as Record<string, unknown>;
			const role: Role = {
				id: "role-careers",
				orgId: ORG_ID,
				...(created as Omit<Role, "id" | "orgId" | "assignments">),
				assignments: [],
			};
			roles.push(role);
			return json(route, role, 201);
		});
		await page.route(ASSIGN_API, async (route) => {
			assigned = route.request().postDataJSON() as Record<string, unknown>;
			roles[0]?.assignments.push({
				id: "assignment-1",
				roleId: "role-careers",
				siteId: "site-homes",
				userId: "user-hr",
				teamId: null,
			});
			return json(route, { assignment: roles[0]?.assignments[0], created: true });
		});

		// The organization page's Roles tab moved to the company's Users page.
		await admin.goto(`/organizations/${ORG_ID}?tab=roles`);
		await admin.waitForShell();
		await expect(page).toHaveURL(/\/users\?.*tab=roles/, { timeout: 15000 });
		const rolesTab = page.getByRole("tab", { name: /^Roles/ });
		await expect(rolesTab).toHaveAttribute("aria-selected", "true", { timeout: 15000 });
		await expect(page.getByText("No custom roles yet.", { exact: false })).toBeVisible();

		await page.getByRole("button", { name: "Create role" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("Name").fill("Careers editor");
		await expect(dialog.getByLabel("Slug")).toHaveValue("careers-editor");
		await expect(dialog.getByRole("row", { name: /Careers/ })).toBeVisible();

		for (const action of ["Create", "Edit", "Publish"]) {
			await dialog.getByRole("checkbox", { name: `${action} in Careers` }).click();
		}
		await expect(dialog.getByRole("checkbox", { name: "View in Careers" })).toBeChecked();
		await expect(dialog.getByRole("checkbox", { name: "View in Stories" })).not.toBeChecked();

		await dialog.getByRole("button", { name: "Create role" }).click();
		await expect(dialog).toBeHidden();
		expect(created).toMatchObject({
			name: "Careers editor",
			slug: "careers-editor",
			grants: [{ collection: "careers", actions: ["view", "create", "edit", "publish"] }],
			media: "none",
			settings: "none",
		});

		await expect(page.getByText("Careers editor")).toBeVisible();
		await page.getByRole("button", { name: "Holders" }).click();
		const holders = page.getByRole("dialog");
		await holders.getByRole("combobox", { name: "Give to" }).click();
		await page.getByRole("option", { name: "Hema" }).click();
		await holders.getByRole("combobox", { name: "Where" }).click();
		await page.getByRole("option", { name: "Svasa Homes" }).click();
		await holders.getByRole("button", { name: "Give role" }).click();
		expect(assigned).toEqual({ siteId: "site-homes", userId: "user-hr" });
		await expect(holders.getByRole("list", { name: "Role holders" })).toContainText("Hema");
		await expect(holders.getByRole("list", { name: "Role holders" })).toContainText("Svasa Homes");

		const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
		const viewport = page.viewportSize();
		expect(scrollHeight).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);
	});
});
