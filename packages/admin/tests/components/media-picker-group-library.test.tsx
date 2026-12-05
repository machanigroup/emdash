import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MediaPickerModal } from "../../src/components/MediaPickerModal";
import type { GroupMediaItem } from "../../src/lib/api/group-media";
import { render } from "../utils/render";

const manifest = vi.hoisted(() => ({ fetchManifest: vi.fn() }));
const group = vi.hoisted(() => ({ fetchGroupMedia: vi.fn() }));

vi.mock("../../src/lib/api/client", async () => ({
	...(await vi.importActual<object>("../../src/lib/api/client")),
	fetchManifest: manifest.fetchManifest,
}));

vi.mock("../../src/lib/api/group-media", async () => ({
	...(await vi.importActual<object>("../../src/lib/api/group-media")),
	fetchGroupMedia: group.fetchGroupMedia,
}));

vi.mock("../../src/lib/api/shared-media", async () => ({
	...(await vi.importActual<object>("../../src/lib/api/shared-media")),
	fetchSharedMediaSources: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../src/lib/api")),
	fetchMediaList: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
	fetchMediaFolders: vi.fn().mockResolvedValue({ items: [] }),
	fetchMediaProviders: vi.fn().mockResolvedValue([]),
	fetchProviderMedia: vi.fn().mockResolvedValue({ items: [] }),
}));

function groupItem(overrides: Partial<GroupMediaItem>): GroupMediaItem {
	return {
		id: "g1",
		filename: "machani-logo.png",
		mimeType: "image/png",
		size: 100,
		width: 400,
		height: 200,
		url: "https://media.example.com/group/g1.png",
		storageKey: "group/g1.png",
		alt: "Machani Group logo",
		caption: null,
		photographer: null,
		credit: null,
		licence: null,
		licenceExpiresAt: null,
		expired: false,
		orgId: null,
		orgName: null,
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

function press(locator: { element(): Element }) {
	(locator.element() as HTMLElement).click();
}

async function renderPicker(onSelect = vi.fn()) {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	const screen = await render(
		<QueryClientProvider client={queryClient}>
			<MediaPickerModal open onOpenChange={vi.fn()} onSelect={onSelect} mimeTypeFilter="image/" />
		</QueryClientProvider>,
	);
	return { screen, onSelect };
}

beforeEach(() => {
	vi.clearAllMocks();
	manifest.fetchManifest.mockResolvedValue({
		version: "test",
		hash: "test",
		collections: {},
		plugins: {},
		multiSite: { siteId: "site-regalium", orgId: "org-regalium", groupLibrary: true },
	});
	group.fetchGroupMedia.mockResolvedValue({
		items: [
			groupItem({}),
			groupItem({
				id: "g2",
				filename: "team.jpg",
				mimeType: "image/jpeg",
				url: "https://media.example.com/group/g2.jpg",
				expired: true,
			}),
		],
		totalCount: 2,
	});
});

describe("MediaPickerModal Group library source", () => {
	it("picks from the Group library for the current site, stored by its absolute URL", async () => {
		const { screen, onSelect } = await renderPicker();
		await expect.element(screen.getByRole("tab", { name: "Group library" })).toBeVisible();
		press(screen.getByRole("tab", { name: "Group library" }));
		await expect.element(screen.getByRole("button", { name: "machani-logo.png" })).toBeVisible();
		expect(group.fetchGroupMedia).toHaveBeenCalledWith(
			expect.objectContaining({ siteId: "site-regalium" }),
		);
		await expect.element(screen.getByText("Licence expired")).toBeVisible();

		press(screen.getByRole("button", { name: "machani-logo.png" }));
		await expect
			.element(screen.getByRole("button", { name: "machani-logo.png" }))
			.toHaveAttribute("aria-pressed", "true");
		press(screen.getByRole("button", { name: "Select", exact: true }));
		await vi.waitFor(() =>
			expect(onSelect).toHaveBeenCalledWith(
				expect.objectContaining({
					id: "g1",
					provider: "group",
					url: "https://media.example.com/group/g1.png",
				}),
			),
		);
	});

	it("has no Group library source when the deployment has none", async () => {
		manifest.fetchManifest.mockResolvedValue({
			version: "test",
			hash: "test",
			collections: {},
			plugins: {},
			multiSite: { siteId: "site-regalium", orgId: "org-regalium" },
		});
		const { screen } = await renderPicker();
		await expect.element(screen.getByRole("tab", { name: "Library" })).toBeVisible();
		expect(screen.getByRole("tab", { name: "Group library" }).query()).toBeNull();
	});
});
