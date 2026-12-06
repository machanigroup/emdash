import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { OrganizationPage } from "../../../src/components/multisite/OrganizationPage";
import { ApiResponseError, type OrganizationDetail } from "../../../src/lib/api";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchOrganization: vi.fn(),
	fetchSiteRefs: vi.fn(),
	addMember: vi.fn(),
	updateMemberRole: vi.fn(),
	removeMember: vi.fn(),
	setSiteRole: vi.fn(),
	createSite: vi.fn(),
	updateSite: vi.fn(),
	cancelInvite: vi.fn(),
	resendInvite: vi.fn(),
	fetchInviteEmailPreview: vi.fn(),
	sendTestInviteEmail: vi.fn(),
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

async function renderPage(tab?: "members" | "invites" | "teams") {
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
	api.addMember.mockResolvedValue({ status: "invited" });
	api.updateMemberRole.mockResolvedValue(undefined);
	api.removeMember.mockResolvedValue(undefined);
	api.setSiteRole.mockResolvedValue(undefined);
});

/** Waits for a visible element with this text: the table and the phone cards both hold each row. */
async function expectVisibleText(
	screen: {
		getByText: (text: string, options?: { exact?: boolean }) => { elements: () => Element[] };
	},
	text: string,
) {
	await vi.waitFor(() =>
		expect(
			screen
				.getByText(text, { exact: true })
				.elements()
				.some((element) => element.checkVisibility()),
		).toBe(true),
	);
}

describe("OrganizationPage", () => {
	it("has no Access tab while resource access is off", async () => {
		const screen = await renderPage();
		await expect.element(screen.getByRole("tab", { name: /Members/ })).toBeVisible();
		expect(screen.getByRole("tab", { name: "Access" }).elements()).toHaveLength(0);
	});

	it("shows the Access tab when the deployment turns resource access on", async () => {
		api.fetchOrganization.mockResolvedValue(org({ resourceAccess: true }));
		const screen = await renderPage();
		await expect.element(screen.getByRole("tab", { name: "Access" })).toBeVisible();
	});

	it("lists the organization's sites, members, and pending invitations", async () => {
		const screen = await renderPage();

		await expect.element(screen.getByRole("heading", { name: "Acme" })).toBeInTheDocument();
		await expect.element(screen.getByText("brand-a.com").first()).toBeInTheDocument();
		await screen.getByRole("tab", { name: "Members (2)" }).click();
		await expect.element(screen.getByText("ravi@example.com").first()).toBeInTheDocument();
		expect(new URLSearchParams(window.location.search).get("tab")).toBe("members");
		await screen.getByRole("tab", { name: "Invitations (1)" }).click();
		await expect.element(screen.getByText("new@example.com").first()).toBeInTheDocument();
	});

	it("shows 50 members a page and searches them", async () => {
		api.fetchOrganization.mockResolvedValue(
			org({
				members: Array.from({ length: 60 }, (_, index) => ({
					userId: `u-${index}`,
					email: `person${index + 1}@example.com`,
					name: `Person ${index + 1}`,
					role: 30,
					siteRoles: [],
				})),
			}),
		);
		const screen = await renderPage("members");
		await expect.element(screen.getByText("1–50 of 60")).toBeVisible();
		await screen.getByRole("button", { name: "Next page" }).click();
		await expect.element(screen.getByText("51–60 of 60")).toBeVisible();
		await userEvent.fill(screen.getByLabelText("Search members"), "person7@");
		await expect.element(screen.getByText("1–1 of 1")).toBeVisible();
		await expectVisibleText(screen, "Person 7");
	});

	it("marks expired invitations and shows when the others expire", async () => {
		api.fetchOrganization.mockResolvedValue(
			org({
				invites: [
					{
						email: "late@example.com",
						role: 30,
						createdAt: "2026-01-01T00:00:00.000Z",
						expiresAt: "2026-01-08T00:00:00.000Z",
						expired: true,
					},
					{
						email: "soon@example.com",
						role: 30,
						createdAt: new Date().toISOString(),
						expiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
						expired: false,
					},
				],
			}),
		);
		const screen = await renderPage("invites");
		await expect.element(screen.getByText("Expired").first()).toBeInTheDocument();
		await expect
			.element(screen.getByRole("row", { name: /soon@example\.com/ }).getByRole("time"))
			.toHaveAttribute("datetime", expect.stringMatching(/^\d{4}-/));
	});

	it("switches the admin to a site from its row", async () => {
		const screen = await renderPage();
		await screen.getByRole("button", { name: "Manage" }).click();
		expect(api.switchToSite).toHaveBeenCalledWith("site-a");
	});

	it("removes a member after confirming", async () => {
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Remove Ravi" }).click();
		await expect
			.element(screen.getByRole("heading", { name: "Remove member?" }))
			.toBeInTheDocument();
		await screen.getByRole("button", { name: "Remove", exact: true }).click();

		await vi.waitFor(() => expect(api.removeMember).toHaveBeenCalledWith("org-1", "u-ravi"));
	});

	it("adds a member by email with the chosen role", async () => {
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Add member" }).click();
		await userEvent.fill(screen.getByLabelText("Email addresses"), "sam@example.com");
		await screen.getByRole("dialog").getByRole("button", { name: "Add 1 member" }).click();

		await vi.waitFor(() =>
			expect(api.addMember).toHaveBeenCalledWith("org-1", { email: "sam@example.com", role: 30 }),
		);
		const results = screen.getByRole("list", { name: "Results" });
		await expect.element(results.getByText("sam@example.com")).toBeVisible();
		await expect.element(results.getByText("Invited")).toBeVisible();
	});

	it("shows roles without controls to members who can't manage the organization", async () => {
		api.fetchOrganization.mockResolvedValue(
			org({ canManageMembers: false, canManageSites: false, viewerRole: 40, invites: [] }),
		);
		const screen = await renderPage("members");

		await expect.element(screen.getByText("ravi@example.com").first()).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Add member" }).query()).toBeNull();
		expect(screen.getByRole("button", { name: "Remove Ravi" }).query()).toBeNull();
		expect(screen.getByRole("button", { name: "Add site" }).query()).toBeNull();
		await expect.element(screen.getByText("Editor").first()).toBeInTheDocument();
	});

	it("shows the account invitation link when no email provider is configured", async () => {
		api.addMember.mockResolvedValue({
			status: "invited",
			inviteUrl: "https://admin.example.com/_emdash/admin/invite/accept?token=abc",
		});
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Add member" }).click();
		await userEvent.fill(screen.getByLabelText("Email addresses"), "sam@example.com");
		await screen.getByRole("dialog").getByRole("button", { name: "Add 1 member" }).click();

		await expect
			.element(screen.getByText("https://admin.example.com/_emdash/admin/invite/accept?token=abc"))
			.toBeVisible();
		await expect
			.element(screen.getByRole("heading", { name: "Send the invitation" }))
			.toBeVisible();
	});

	it("invites several people at once and writes one email to all of them", async () => {
		api.addMember.mockImplementation(async (_org: string, { email }: { email: string }) => {
			if (email === "ravi@example.com") return { status: "added" };
			if (email === "dup@example.com") throw new Error("This person is already a member");
			return { status: "invited" };
		});
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Add member" }).click();
		await userEvent.fill(
			screen.getByLabelText("Email addresses"),
			"sam@example.com, Ravi@example.com\nana@example.com;dup@example.com sam@example.com",
		);
		await screen.getByRole("dialog").getByRole("button", { name: "Add 4 members" }).click();

		await vi.waitFor(() => expect(api.addMember).toHaveBeenCalledTimes(4));
		const results = screen.getByRole("list", { name: "Results" });
		await expect.element(results.getByText("Added")).toBeVisible();
		await expect.element(results.getByText("This person is already a member")).toBeVisible();

		const gmail = new URL(
			screen.getByRole("link", { name: "Open in Gmail" }).element().getAttribute("href")!,
		);
		expect(gmail.origin).toBe("https://mail.google.com");
		expect(gmail.searchParams.get("bcc")?.split(",")).toEqual([
			"sam@example.com",
			"ravi@example.com",
			"ana@example.com",
		]);
		expect(gmail.searchParams.get("body")).toContain("Sign in with Google");
		expect(gmail.searchParams.get("body")).toContain("/_emdash/admin");

		const mail = screen
			.getByRole("link", { name: "Open in email app" })
			.element()
			.getAttribute("href")!;
		expect(mail.startsWith("mailto:?bcc=")).toBe(true);
	});

	describe("with an email provider", () => {
		beforeEach(() => {
			api.fetchOrganization.mockResolvedValue(org({ inviteEmail: true }));
		});

		it("lists who was emailed and who wasn't, and offers the manual email only for those", async () => {
			api.addMember.mockImplementation(async (_org: string, { email }: { email: string }) => {
				if (email === "ravi@example.com") return { status: "added", emailDelivery: "sent" };
				if (email === "late@example.com") {
					return {
						status: "invited",
						emailDelivery: "daily_limit",
						inviteUrl: "https://admin.example.com/_emdash/admin/invite/accept?token=late",
					};
				}
				return { status: "invited", emailDelivery: "sent" };
			});
			const screen = await renderPage("members");
			await screen.getByRole("button", { name: "Add member" }).click();
			await userEvent.fill(
				screen.getByLabelText("Email addresses"),
				"sam@example.com, ravi@example.com, late@example.com",
			);
			await screen
				.getByRole("dialog")
				.getByRole("button", { name: "Add and email 3 people" })
				.click();

			const results = screen.getByRole("list", { name: "Results" });
			await expect.element(results.getByText("Sent", { exact: true })).toBeVisible();
			await expect.element(results.getByText("Added (email sent)")).toBeVisible();
			await expect.element(results.getByText("Not sent", { exact: true })).toBeVisible();
			await expect
				.element(
					results.getByText("Today's email limit is reached. Resend the invitation tomorrow."),
				)
				.toBeVisible();
			await expect
				.element(
					results.getByText("https://admin.example.com/_emdash/admin/invite/accept?token=late"),
				)
				.toBeVisible();
			const gmail = new URL(
				screen.getByRole("link", { name: "Open in Gmail" }).element().getAttribute("href")!,
			);
			expect(gmail.searchParams.get("to")).toBe("late@example.com");
		});

		it("says the invitations were sent when every email went out", async () => {
			api.addMember.mockResolvedValue({ status: "invited", emailDelivery: "sent" });
			const screen = await renderPage("members");
			await screen.getByRole("button", { name: "Add member" }).click();
			await userEvent.fill(screen.getByLabelText("Email addresses"), "sam@example.com");
			await screen
				.getByRole("dialog")
				.getByRole("button", { name: "Add and email 1 person" })
				.click();

			await expect.element(screen.getByRole("heading", { name: "Invitations sent" })).toBeVisible();
			expect(screen.getByRole("link", { name: "Open in Gmail" }).query()).toBeNull();
		});

		it("waits for the per-minute email limit and carries on with the list", async () => {
			api.addMember
				.mockRejectedValueOnce(
					new ApiResponseError(429, "RATE_LIMITED", "Too many emails", { retryAfter: 1 }),
				)
				.mockResolvedValue({ status: "invited", emailDelivery: "sent" });
			const screen = await renderPage("members");
			await screen.getByRole("button", { name: "Add member" }).click();
			await userEvent.fill(screen.getByLabelText("Email addresses"), "sam@example.com");
			await screen
				.getByRole("dialog")
				.getByRole("button", { name: "Add and email 1 person" })
				.click();

			await expect
				.element(
					screen.getByText("Sent 0 of 1. Waiting a minute to stay within the email limit..."),
				)
				.toBeVisible();
			const results = screen.getByRole("list", { name: "Results" });
			await expect.element(results.getByText("Sent", { exact: true })).toBeVisible();
			expect(api.addMember).toHaveBeenCalledTimes(2);
		});

		it("previews the email in a sandboxed frame and sends the admin a test copy", async () => {
			api.fetchInviteEmailPreview.mockResolvedValue({
				subject: "Priya invited you to Acme",
				html: "<!DOCTYPE html><html><body><h1>You're invited to Acme</h1></body></html>",
				text: "You're invited to Acme",
				canSend: true,
			});
			api.sendTestInviteEmail.mockResolvedValue({ to: "priya@example.com", emailDelivery: "sent" });
			const screen = await renderPage("members");
			await screen.getByRole("button", { name: "Add member" }).click();
			await userEvent.fill(screen.getByLabelText("Email addresses"), "sam@example.com");
			await screen.getByRole("button", { name: "Preview email" }).click();

			const frame = screen.getByTitle("Invitation email preview");
			await expect.element(frame).toBeVisible();
			expect(frame.element().getAttribute("sandbox")).toBe("");
			expect(frame.element().getAttribute("srcdoc")).toContain("You're invited to Acme");
			await expect.element(screen.getByText("Priya invited you to Acme")).toBeVisible();
			expect(api.fetchInviteEmailPreview).toHaveBeenCalledWith("org-1", {
				role: 30,
				email: "sam@example.com",
			});

			await screen.getByRole("button", { name: "Send me a test" }).click();
			await vi.waitFor(() =>
				expect(api.sendTestInviteEmail).toHaveBeenCalledWith("org-1", { role: 30 }),
			);
			await expect.element(screen.getByText("Test email sent to priya@example.com")).toBeVisible();
			expect(api.addMember).not.toHaveBeenCalled();
		});

		it("resends a pending invitation", async () => {
			api.resendInvite.mockResolvedValue({
				email: "new@example.com",
				expiresAt: "2026-12-10T00:00:00.000Z",
				emailDelivery: "sent",
			});
			const screen = await renderPage("invites");
			await screen.getByRole("button", { name: "Resend invitation" }).click();

			await vi.waitFor(() =>
				expect(api.resendInvite).toHaveBeenCalledWith("org-1", "new@example.com"),
			);
			await expect.element(screen.getByText("Invitation sent to new@example.com")).toBeVisible();
		});
	});

	it("renews a pending invitation and shows its link when no email provider is active", async () => {
		api.resendInvite.mockResolvedValue({
			email: "new@example.com",
			expiresAt: "2026-12-10T00:00:00.000Z",
			inviteUrl: "https://admin.example.com/_emdash/admin/invite/accept?token=renewed",
		});
		const screen = await renderPage("invites");
		await screen.getByRole("button", { name: "Resend invitation" }).click();

		await expect
			.element(
				screen.getByText("https://admin.example.com/_emdash/admin/invite/accept?token=renewed"),
			)
			.toBeVisible();
	});

	it("refuses a list with something that isn't an email address", async () => {
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Add member" }).click();
		await userEvent.fill(screen.getByLabelText("Email addresses"), "sam@example.com, not-an-email");

		await expect.element(screen.getByText("Not an email address: not-an-email")).toBeVisible();
		await expect
			.element(screen.getByRole("dialog").getByRole("button", { name: "Add 1 member" }))
			.toBeDisabled();
	});

	it("opens a member's site roles and closes with Done", async () => {
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Site roles of Ravi" }).click();
		const dialog = screen.getByRole("dialog", { name: "Site roles of Ravi" });
		await expect.element(dialog.getByText("Brand A")).toBeVisible();
		await dialog.getByRole("button", { name: "Done" }).click();
		await expect.element(dialog).not.toBeInTheDocument();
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

describe("OrganizationPage teams", () => {
	const brand = {
		id: "team-brand",
		orgId: "org-1",
		slug: "brand",
		name: "Brand",
		memberIds: ["u-ravi"],
	};

	beforeEach(() => {
		api.fetchOrganization.mockResolvedValue(org({ teams: [brand] }));
		api.createTeam.mockResolvedValue({ ...brand, id: "team-legal", slug: "legal", name: "Legal" });
		api.updateTeam.mockResolvedValue(brand);
		api.deleteTeam.mockResolvedValue(undefined);
		api.addTeamMember.mockResolvedValue(undefined);
		api.removeTeamMember.mockResolvedValue(undefined);
	});

	it("lists each team with its handle and members", async () => {
		const screen = await renderPage("teams");
		await expect.element(screen.getByRole("heading", { name: "Teams" })).toBeInTheDocument();
		await expect.element(screen.getByText("@brand")).toBeInTheDocument();
		await expect.element(screen.getByText("1 member")).toBeInTheDocument();
	});

	it("creates a team with a slug taken from its name", async () => {
		const screen = await renderPage("teams");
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
		const screen = await renderPage("teams");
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
		const screen = await renderPage("teams");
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
		const screen = await renderPage("teams");
		await screen.getByRole("button", { name: "Delete Brand" }).click();
		await expect.element(screen.getByRole("heading", { name: "Delete team?" })).toBeInTheDocument();
		await screen.getByRole("button", { name: "Delete", exact: true }).click();
		await vi.waitFor(() => expect(api.deleteTeam).toHaveBeenCalledWith("org-1", "team-brand"));
	});

	it("invites people straight into the teams chosen in Add member", async () => {
		const screen = await renderPage("members");
		await screen.getByRole("button", { name: "Add member" }).click();
		const dialog = screen.getByRole("dialog");
		await userEvent.fill(dialog.getByLabelText("Email addresses"), "sam@example.com");
		await dialog.getByRole("checkbox", { name: "Brand" }).click();
		await dialog.getByRole("button", { name: "Add 1 member" }).click();
		await vi.waitFor(() =>
			expect(api.addMember).toHaveBeenCalledWith("org-1", {
				email: "sam@example.com",
				role: 30,
				teamIds: ["team-brand"],
			}),
		);
	});

	it("names the teams a pending invitation joins", async () => {
		api.fetchOrganization.mockResolvedValue(
			org({
				teams: [brand],
				invites: [
					{
						email: "new@example.com",
						role: 30,
						createdAt: "2026-11-24T00:00:00.000Z",
						teamIds: ["team-brand"],
					},
				],
			}),
		);
		const screen = await renderPage("invites");
		await expect.element(screen.getByRole("cell", { name: "Joins Brand" })).toBeInTheDocument();
	});

	it("shows teams without controls to members who can't manage the organization", async () => {
		api.fetchOrganization.mockResolvedValue(
			org({
				canManageMembers: false,
				canManageSites: false,
				viewerRole: 40,
				invites: [],
				teams: [brand],
			}),
		);
		const screen = await renderPage("teams");
		await expect.element(screen.getByText("@brand")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Create team" }).elements()).toHaveLength(0);
		expect(screen.getByRole("button", { name: "Delete Brand" }).elements()).toHaveLength(0);
	});
});
