import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { GroupLibraryPage } from "../../../src/components/multisite/GroupLibraryPage";
import type { GroupLibraryOverview, GroupMediaItem } from "../../../src/lib/api/group-media";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchGroupLibraryOverview: vi.fn(),
	fetchGroupMedia: vi.fn(),
	fetchGroupMediaUsage: vi.fn(),
	updateGroupMedia: vi.fn(),
	deleteGroupMedia: vi.fn(),
	bulkUpdateGroupMedia: vi.fn(),
	uploadGroupMedia: vi.fn(),
	replaceGroupMediaFile: vi.fn(),
	fetchBrandKit: vi.fn(),
	saveBrandKit: vi.fn(),
	addBrandAdmin: vi.fn(),
	removeBrandAdmin: vi.fn(),
}));

vi.mock("../../../src/lib/api/group-media", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api/group-media")),
	...api,
}));

const overview: GroupLibraryOverview = {
	configured: true,
	canManage: true,
	isDeploymentAdmin: true,
	orgs: [
		{ id: "org-machani", name: "Machani Group", assetCount: 1 },
		{ id: "org-regalium", name: "Regalium", assetCount: 0 },
	],
	groupAssetCount: 1,
	tags: ["logo"],
	admins: [],
};

function asset(overrides: Partial<GroupMediaItem> = {}): GroupMediaItem {
	return {
		id: "asset-1",
		filename: "machani-logo.png",
		mimeType: "image/png",
		size: 100,
		width: 4,
		height: 4,
		url: "https://media.example.com/group/asset-1.png",
		storageKey: "group/asset-1.png",
		alt: "Machani Group logo",
		caption: null,
		photographer: null,
		credit: null,
		licence: null,
		licenceExpiresAt: null,
		expired: false,
		orgId: "org-machani",
		orgName: "Machani Group",
		brandRole: "logo_light",
		tags: ["logo"],
		allowedOrgIds: [],
		blurhash: null,
		dominantColor: null,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

async function renderPage() {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return render(
		<Toasty>
			<QueryClientProvider client={queryClient}>
				<div style={{ height: "800px" }}>
					<GroupLibraryPage />
				</div>
			</QueryClientProvider>
		</Toasty>,
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchGroupLibraryOverview.mockResolvedValue(overview);
	api.fetchGroupMedia.mockResolvedValue({
		items: [
			asset(),
			asset({
				id: "asset-2",
				filename: "team.jpg",
				mimeType: "image/jpeg",
				orgId: null,
				orgName: null,
				brandRole: null,
				tags: [],
				expired: true,
				licence: "Getty Images",
			}),
		],
		totalCount: 2,
	});
	api.fetchGroupMediaUsage.mockResolvedValue({
		total: 4,
		sites: [
			{
				siteId: "site-xarpie",
				siteName: "Xarpie",
				entries: [
					{ collection: "pages", contentId: "a", title: "Home" },
					{ collection: "pages", contentId: "b", title: "About" },
					{ collection: "posts", contentId: "c", title: "News" },
				],
			},
			{
				siteId: "site-regalium",
				siteName: "Regalium",
				entries: [{ collection: "pages", contentId: "d", title: "Home" }],
			},
		],
	});
	api.updateGroupMedia.mockImplementation(async (_id: string, update: object) => ({
		...asset(),
		...update,
	}));
	api.bulkUpdateGroupMedia.mockResolvedValue(2);
});

describe("GroupLibraryPage", () => {
	it("lists assets with their folder and warns about expired licences", async () => {
		const screen = await renderPage();
		await expect.element(screen.getByRole("heading", { name: "Group library" })).toBeVisible();
		await expect.element(screen.getByText("machani-logo.png")).toBeVisible();
		await expect.element(screen.getByText("Licence expired")).toBeInTheDocument();
		await expect.element(screen.getByText("1–2 of 2")).toBeVisible();
	});

	it("opens an asset, shows where it's used, and won't delete it while it is", async () => {
		const screen = await renderPage();
		await screen.getByRole("button", { name: "machani-logo.png" }).click();
		const panel = screen.getByTestId("group-asset-panel");
		await expect
			.element(panel.getByTestId("group-asset-usage"))
			.toHaveTextContent("Used on Xarpie: 3 entries, Regalium: 1 entry");
		await expect.element(panel.getByRole("button", { name: "Delete" })).toBeDisabled();
	});

	it("saves an asset's details from its form", async () => {
		const screen = await renderPage();
		await screen.getByRole("button", { name: "machani-logo.png" }).click();
		const panel = screen.getByTestId("group-asset-panel");
		await userEvent.fill(panel.getByLabelText("Credit"), "Studio North");
		await userEvent.fill(panel.getByLabelText("Tags"), "logo, brand");
		await userEvent.fill(panel.getByLabelText("Licence ends"), "2027-06-30");
		await panel.getByRole("button", { name: "Save" }).click();
		await vi.waitFor(() =>
			expect(api.updateGroupMedia).toHaveBeenCalledWith(
				"asset-1",
				expect.objectContaining({
					credit: "Studio North",
					tags: ["logo", "brand"],
					licenceExpiresAt: "2027-06-30",
				}),
			),
		);
	});

	it("edits several assets at once", async () => {
		const screen = await renderPage();
		await screen.getByRole("checkbox", { name: "Select every asset on this page" }).click();
		await screen.getByRole("button", { name: "Edit selected" }).click();
		const dialog = screen.getByRole("dialog");
		await userEvent.fill(dialog.getByLabelText("Add tags"), "campaign");
		await userEvent.fill(dialog.getByLabelText("Licence", { exact: true }), "Royalty-free");
		await dialog.getByRole("button", { name: "Apply" }).click();
		await vi.waitFor(() =>
			expect(api.bulkUpdateGroupMedia).toHaveBeenCalledWith({
				ids: ["asset-1", "asset-2"],
				addTags: ["campaign"],
				licence: "Royalty-free",
			}),
		);
	});

	it("tells people who can't manage it how to use it instead", async () => {
		api.fetchGroupLibraryOverview.mockResolvedValue({
			...overview,
			canManage: false,
			isDeploymentAdmin: false,
		});
		const screen = await renderPage();
		await expect
			.element(screen.getByText("Only Deployment Admins and brand admins manage the Group library"))
			.toBeVisible();
		expect(screen.getByRole("button", { name: "Add files" }).query()).toBeNull();
	});
});
