import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { SecondFactorGate } from "../../src/components/auth/SecondFactorGate";
import { MediaStorageImportDialog } from "../../src/components/MediaStorageImportDialog";
import { RevisionRollbackDialog } from "../../src/components/revisions/RevisionRollbackDialog";
import { AdminBrandingProvider } from "../../src/lib/admin-branding-context";
import type { RollbackPreview } from "../../src/lib/api/rollback";
import { FITS, layoutOverflow } from "../utils/layout";
import { render } from "../utils/render";

/**
 * The custom screens the admin UI standard lists without layout tests: the roll back dialog, the
 * passkey step on the sign-in layout, and Import from storage. Each must fit a 360, 768, 1280 and
 * 1920px screen in both directions, with long content, and never scroll the window sideways.
 */

const rollback = vi.hoisted(() => ({ fetchRollbackPreview: vi.fn(), rollBackToRevision: vi.fn() }));
vi.mock("../../src/lib/api/rollback", () => rollback);

const api = vi.hoisted(() => ({
	fetchPasskeys: vi.fn(),
	scanMediaStorage: vi.fn(),
	importMediaFromStorage: vi.fn(),
}));
vi.mock("../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../src/lib/api")),
	...api,
}));

const SCREENS = [
	[360, 740],
	[768, 1024],
	[1280, 800],
	[1920, 1080],
] as const;
const CASES = SCREENS.flatMap(([width, height]) =>
	(["ltr", "rtl"] as const).map((dir) => [width, height, dir] as const),
);

const longTitle =
	"Announcing the opening of our new flagship residential development in the heart of the city";

const preview: RollbackPreview = {
	revision: {
		id: "rev-1",
		createdAt: "2026-10-14 09:30:00",
		publishedAt: "2026-10-14 09:30:00",
		author: { id: "u-priya", name: "Priya Venkataramana Subramanian" },
		data: { title: longTitle },
	},
	entry: {
		collection: "posts",
		id: "p1",
		locale: "en",
		status: "published",
		liveRevisionId: "rev-2",
		draftRevisionId: null,
	},
	live: { revisionId: "rev-2", data: { title: `${longTitle}, updated` } },
	collection: {
		label: "Announcements and press releases",
		labelSingular: "Announcement",
		fields: { title: { kind: "string", label: "Title" } },
	},
};

beforeEach(() => {
	vi.clearAllMocks();
	rollback.fetchRollbackPreview.mockResolvedValue(preview);
	api.fetchPasskeys.mockResolvedValue([]);
	api.scanMediaStorage.mockResolvedValue({
		items: Array.from({ length: 30 }, (_, index) => ({
			key: `products/2026/launch-campaign/very-long-file-name-for-the-hero-image-${index}.png`,
			filename: `very-long-file-name-for-the-hero-image-${index}.png`,
			mimeType: "image/png",
			size: 2048 * (index + 1),
			directory: "products/2026/launch-campaign",
		})),
		scannedCount: 30,
	});
});

afterEach(() => {
	document.documentElement.dir = "ltr";
});

/** The window never scrolls sideways, and `element` lies inside the screen. */
function expectOnScreen(element: Element, width: number) {
	const scroller = document.scrollingElement!;
	expect(scroller.scrollWidth, "window scrolls sideways").toBeLessThanOrEqual(scroller.clientWidth);
	const box = element.getBoundingClientRect();
	expect(box.left).toBeGreaterThanOrEqual(-1);
	expect(box.right).toBeLessThanOrEqual(width + 1);
}

describe("custom screens fit every screen", () => {
	it.each(CASES)("roll back dialog at %ix%i (%s)", async (width, height, dir) => {
		await page.viewport(width, height);
		document.documentElement.dir = dir;
		const screen = await render(
			<RevisionRollbackDialog
				open
				onClose={() => {}}
				target={{ revisionId: "rev-1" }}
				onRolledBack={() => {}}
			/>,
			{ wrapper: Toasty },
		);
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog).toHaveTextContent("Changed the title");
		expectOnScreen(dialog.element(), width);
		expect(layoutOverflow(dialog.element())).toEqual(FITS);
	});

	it.each(CASES)("passkey step at %ix%i (%s)", async (width, height, dir) => {
		await page.viewport(width, height);
		document.documentElement.dir = dir;
		const screen = await render(
			<AdminBrandingProvider
				adminBranding={{
					loginLogos: [
						{ src: "/a.svg", name: "Machani Group" },
						{ src: "/b.svg", name: "Svasa Life" },
					],
				}}
			>
				<SecondFactorGate />
			</AdminBrandingProvider>,
		);
		const heading = screen.getByRole("heading", { name: "Set up your passkey" });
		await expect.element(heading).toBeVisible();
		expectOnScreen(screen.getByRole("button", { name: "Set up passkey" }).element(), width);
		expect(layoutOverflow(screen.container)).toEqual(FITS);
	});

	it.each(CASES)("import from storage at %ix%i (%s)", async (width, height, dir) => {
		await page.viewport(width, height);
		document.documentElement.dir = dir;
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
		});
		const screen = await render(
			<MediaStorageImportDialog open onClose={() => {}} onImported={() => {}} />,
			{
				wrapper: ({ children }) => (
					<Toasty>
						<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
					</Toasty>
				),
			},
		);
		const dialog = screen.getByRole("dialog");
		await screen.getByRole("button", { name: "Scan storage" }).click();
		await expect.element(screen.getByRole("button", { name: "Add 30 files" })).toBeEnabled();
		expectOnScreen(dialog.element(), width);
		expect(layoutOverflow(dialog.element())).toEqual(FITS);
	});
});
