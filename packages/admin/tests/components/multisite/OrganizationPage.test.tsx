import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { OrganizationPage } from "../../../src/components/multisite/OrganizationPage";
import { TeamsSection } from "../../../src/components/multisite/TeamsSection";
import { ApiResponseError, type OrganizationDetail } from "../../../src/lib/api";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchOrganization: vi.fn(),
	fetchSiteRefs: vi.fn(),
	createSite: vi.fn(),
	updateSite: vi.fn(),
	renameOrganization: vi.fn(),
	switchToSite: vi.fn(),
	createSiteSignInLink: vi.fn(),
	createTeam: vi.fn(),
	updateTeam: vi.fn(),
	deleteTeam: vi.fn(),
	addTeamMember: vi.fn(),
	removeTeamMember: vi.fn(),
}));

const siteApi = vi.hoisted(() => ({
	setSiteLogo: vi.fn(),
	uploadSiteLogo: vi.fn(),
	fetchSharedMedia: vi.fn(),
}));

vi.mock("../../../src/lib/api/multisite", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/multisite")),
	setSiteLogo: siteApi.setSiteLogo,
	uploadSiteLogo: siteApi.uploadSiteLogo,
}));

vi.mock("../../../src/lib/api/shared-media", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/shared-media")),
	fetchSharedMedia: siteApi.fetchSharedMedia,
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

function org(overrides: Partial<OrganizationDetail> = {}): OrganizationDetail {
	return {
		id: "org-1",
		slug: "acme",
		name: "Acme",
		viewerRole: 50,
		canManageMembers: true,
		canManageSites: true,
		sites: [
			{
				id: "site-a",
				orgId: "org-1",
				slug: "brand-a",
				name: "Brand A",
				databaseRef: "brand-a",
				storageRef: null,
				status: "active",
				hostnames: ["brand-a.com"],
				primaryHostname: "brand-a.com",
				url: "https://brand-a.com",
			},
		],
		members: [
			{ userId: "u-priya", email: "priya@example.com", name: "Priya", role: 50, siteRoles: [] },
			{ userId: "u-ravi", email: "ravi@example.com", name: "Ravi", role: 40, siteRoles: [] },
		],
		invites: [{ email: "new@example.com", role: 30, createdAt: "2026-11-24T00:00:00.000Z" }],
		...overrides,
	};
}

async function renderPage(tab?: string) {
	window.history.replaceState(null, "", tab ? `/?tab=${tab}` : "/");
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return render(
		<Toasty>
			<QueryClientProvider client={queryClient}>
				<OrganizationPage orgId="org-1" />
			</QueryClientProvider>
		</Toasty>,
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchOrganization.mockResolvedValue(org());
	api.fetchSiteRefs.mockResolvedValue({ databases: ["default", "brand-a"], storages: ["default"] });
});

describe("OrganizationPage", () => {
	it("has no Access tab while resource access is off", async () => {
		const screen = await renderPage();
		await expect.element(screen.getByRole("tab", { name: /People/ })).toBeVisible();
		expect(screen.getByRole("tab", { name: "Access" }).elements()).toHaveLength(0);
	});

	it("shows the Access tab when the deployment turns resource access on", async () => {
		api.fetchOrganization.mockResolvedValue(org({ resourceAccess: true }));
		const screen = await renderPage();
		await expect.element(screen.getByRole("tab", { name: "Access" })).toBeVisible();
	});

	it("lists the organization's sites and opens its people", async () => {
		const screen = await renderPage();

		await expect.element(screen.getByRole("heading", { name: "Acme" })).toBeInTheDocument();
		await expect.element(screen.getByText("brand-a.com").first()).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: /Invitations/ }).elements()).toHaveLength(0);
		await screen.getByRole("tab", { name: "People (2)" }).click();
		expect(new URLSearchParams(window.location.search).get("tab")).toBe("members");
	});

	it.each(["members", "invites", "teams", "roles"])(
		"keeps only Sites, People and Extra access, and opens Sites for ?tab=%s",
		async (moved) => {
			api.fetchOrganization.mockResolvedValue(org({ resourceAccess: true }));
			const screen = await renderPage(moved);
			await expect.element(screen.getByText("brand-a.com").first()).toBeInTheDocument();
			expect(screen.getByRole("tab").elements()).toHaveLength(3);
			for (const name of [/^Sites/, /^People/, "Extra access"]) {
				await expect.element(screen.getByRole("tab", { name })).toBeVisible();
			}
			expect(screen.getByRole("button", { name: "Add member" }).elements()).toHaveLength(0);
			expect(screen.getByRole("heading", { name: "Teams" }).elements()).toHaveLength(0);
		},
	);

	it("switches the admin to a site from its row", async () => {
		const screen = await renderPage();
		await screen.getByRole("button", { name: "Manage" }).click();
		expect(api.switchToSite).toHaveBeenCalledWith("site-a");
	});

	describe("editing a site", () => {
		const twoHosts = () =>
			org({
				contentLocales: { defaultLocale: "en", locales: ["en", "hi", "te"] },
				sites: [
					{
						...org().sites[0]!,
						hostnames: ["brand-a.com", "www.brand-a.com"],
						locales: null,
						logo: null,
					},
				],
			});

		it("reorders, removes, and adds hostnames, and saves the site's languages", async () => {
			api.fetchOrganization.mockResolvedValue(twoHosts());
			api.updateSite.mockResolvedValue(undefined);
			const screen = await renderPage();
			await screen.getByRole("button", { name: "Edit Brand A" }).click();
			const dialog = screen.getByRole("dialog", { name: "Edit Brand A" });

			await dialog.getByRole("button", { name: "Make primary" }).click();
			await dialog.getByRole("button", { name: "Remove brand-a.com" }).click();
			await userEvent.fill(dialog.getByLabelText("Add a hostname"), "not a host");
			await dialog.getByRole("button", { name: "Add", exact: true }).click();
			await expect
				.element(dialog.getByText("Enter a domain name such as www.example.com."))
				.toBeVisible();
			await userEvent.fill(
				dialog.getByLabelText("Add a hostname"),
				"https://Shop.Brand-A.com/home",
			);
			await dialog.getByRole("button", { name: "Add", exact: true }).click();

			await expect
				.element(dialog.getByRole("checkbox", { name: "English (default)" }))
				.toBeDisabled();
			await dialog.getByRole("checkbox", { name: "Telugu" }).click();
			await dialog.getByRole("button", { name: "Save" }).click();

			await vi.waitFor(() =>
				expect(api.updateSite).toHaveBeenCalledWith("site-a", {
					name: "Brand A",
					hostnames: ["www.brand-a.com", "shop.brand-a.com"],
					status: "active",
					locales: ["en", "hi"],
				}),
			);
		});

		it("marks the hostnames another site already uses", async () => {
			api.fetchOrganization.mockResolvedValue(twoHosts());
			api.updateSite.mockRejectedValue(
				new ApiResponseError(409, "HOSTNAME_TAKEN", "Another site already uses www.brand-a.com", {
					conflicts: [{ hostname: "www.brand-a.com", siteId: "site-b", siteName: "Brand B" }],
				}),
			);
			const screen = await renderPage();
			await screen.getByRole("button", { name: "Edit Brand A" }).click();
			const dialog = screen.getByRole("dialog", { name: "Edit Brand A" });
			await dialog.getByRole("button", { name: "Save" }).click();

			await expect.element(dialog.getByText("Used by Brand B")).toBeVisible();
			await expect.element(dialog.getByRole("alert")).toHaveTextContent("www.brand-a.com");
		});

		it("leaves out languages when the deployment has one", async () => {
			api.updateSite.mockResolvedValue(undefined);
			const screen = await renderPage();
			await screen.getByRole("button", { name: "Edit Brand A" }).click();
			const dialog = screen.getByRole("dialog", { name: "Edit Brand A" });
			expect(dialog.getByText("Content languages").query()).toBeNull();
			await dialog.getByRole("button", { name: "Save" }).click();
			await vi.waitFor(() =>
				expect(api.updateSite).toHaveBeenCalledWith("site-a", {
					name: "Brand A",
					hostnames: ["brand-a.com"],
					status: "active",
				}),
			);
		});

		it("picks a logo from the site's media library", async () => {
			api.fetchOrganization.mockResolvedValue(twoHosts());
			siteApi.fetchSharedMedia.mockResolvedValue({
				items: [
					{
						id: "m-logo",
						filename: "logo.png",
						mimeType: "image/png",
						previewUrl: "https://brand-a.com/_emdash/api/media/file/logo.png",
					},
				],
			});
			siteApi.setSiteLogo.mockResolvedValue({
				mediaId: "m-logo",
				url: "https://brand-a.com/_emdash/api/media/file/logo.png",
			});
			const screen = await renderPage();
			await screen.getByRole("button", { name: "Edit Brand A" }).click();
			await screen.getByRole("button", { name: "Choose from media" }).click();
			const picker = screen.getByRole("dialog", { name: "Choose a logo" });
			await picker.getByRole("button", { name: "Use logo.png" }).click();

			await vi.waitFor(() => expect(siteApi.setSiteLogo).toHaveBeenCalledWith("site-a", "m-logo"));
			expect(siteApi.fetchSharedMedia).toHaveBeenCalledWith(
				"site-a",
				expect.objectContaining({ mimeType: "image/" }),
			);
			await expect.element(screen.getByRole("img", { name: "Logo of Brand A" })).toBeVisible();
			await expect.element(picker).not.toBeInTheDocument();
		});

		it("uploads a logo into the site's media library", async () => {
			api.fetchOrganization.mockResolvedValue(twoHosts());
			siteApi.uploadSiteLogo.mockResolvedValue({ mediaId: "m-new", url: null });
			const screen = await renderPage();
			await screen.getByRole("button", { name: "Edit Brand A" }).click();
			const file = new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" });
			await userEvent.upload(screen.getByLabelText("Upload a logo"), file);

			await vi.waitFor(() =>
				expect(siteApi.uploadSiteLogo).toHaveBeenCalledWith("site-a", expect.any(File)),
			);
			await expect.element(screen.getByText(/media has no public address yet/)).toBeVisible();
		});
	});
});

describe("TeamsSection", () => {
	const brand = {
		id: "team-brand",
		orgId: "org-1",
		slug: "brand",
		name: "Brand",
		memberIds: ["u-ravi"],
	};

	function renderTeams(detail = org({ teams: [brand] })) {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
		});
		return render(
			<Toasty>
				<QueryClientProvider client={queryClient}>
					<TeamsSection org={detail} />
				</QueryClientProvider>
			</Toasty>,
		);
	}

	beforeEach(() => {
		api.createTeam.mockResolvedValue({ ...brand, id: "team-legal", slug: "legal", name: "Legal" });
		api.updateTeam.mockResolvedValue(brand);
		api.deleteTeam.mockResolvedValue(undefined);
		api.addTeamMember.mockResolvedValue(undefined);
		api.removeTeamMember.mockResolvedValue(undefined);
	});

	it("lists each team with its handle and members", async () => {
		const screen = await renderTeams();
		await expect.element(screen.getByRole("heading", { name: "Teams" })).toBeInTheDocument();
		await expect.element(screen.getByText("@brand")).toBeInTheDocument();
		await expect.element(screen.getByText("1 member")).toBeInTheDocument();
	});

	it("creates a team with a slug taken from its name", async () => {
		const screen = await renderTeams();
		await screen.getByRole("button", { name: "Create team" }).click();
		await userEvent.fill(screen.getByRole("dialog").getByLabelText("Name"), "Legal and Compliance");
		await screen.getByRole("dialog").getByRole("button", { name: "Create team" }).click();
		await vi.waitFor(() =>
			expect(api.createTeam).toHaveBeenCalledWith("org-1", {
				name: "Legal and Compliance",
				slug: "legal-and-compliance",
			}),
		);
	});

	it("sends only what changed when a team is renamed", async () => {
		const screen = await renderTeams();
		await screen.getByRole("button", { name: "Edit Brand", exact: true }).click();
		await userEvent.fill(screen.getByRole("dialog").getByLabelText("Name"), "Brand and design");
		await screen.getByRole("dialog").getByRole("button", { name: "Save" }).click();
		await vi.waitFor(() =>
			expect(api.updateTeam).toHaveBeenCalledWith("org-1", "team-brand", {
				name: "Brand and design",
			}),
		);
	});

	it("adds an organization member to a team and takes another out", async () => {
		const screen = await renderTeams();
		await screen.getByRole("button", { name: "Members", exact: true }).click();
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog.getByRole("list", { name: "Team members" })).toBeInTheDocument();
		await dialog.getByRole("button", { name: "Remove Ravi from the team" }).click();
		await vi.waitFor(() =>
			expect(api.removeTeamMember).toHaveBeenCalledWith("org-1", "team-brand", "u-ravi"),
		);

		await dialog.getByLabelText("Add a member").click();
		await screen.getByRole("option", { name: "Priya" }).click();
		await dialog.getByRole("button", { name: "Add to team" }).click();
		await vi.waitFor(() =>
			expect(api.addTeamMember).toHaveBeenCalledWith("org-1", "team-brand", "u-priya"),
		);
	});

	it("deletes a team after confirming", async () => {
		const screen = await renderTeams();
		await screen.getByRole("button", { name: "Delete Brand" }).click();
		await expect.element(screen.getByRole("heading", { name: "Delete team?" })).toBeInTheDocument();
		await screen.getByRole("button", { name: "Delete", exact: true }).click();
		await vi.waitFor(() => expect(api.deleteTeam).toHaveBeenCalledWith("org-1", "team-brand"));
	});

	it("shows teams without controls to members who can't manage the organization", async () => {
		const screen = await renderTeams(
			org({
				canManageMembers: false,
				canManageSites: false,
				viewerRole: 40,
				invites: [],
				teams: [brand],
			}),
		);
		await expect.element(screen.getByText("@brand")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Create team" }).elements()).toHaveLength(0);
		expect(screen.getByRole("button", { name: "Delete Brand" }).elements()).toHaveLength(0);
	});
});
