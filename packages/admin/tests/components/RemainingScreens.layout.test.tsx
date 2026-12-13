import { Sidebar, Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { SiteSwitcher } from "../../src/components/multisite/SiteSwitcher";
import { RevisionHistory } from "../../src/components/RevisionHistory";
import { LandingPageSetting } from "../../src/components/settings/LandingPageSetting";
import { AdminBrandingProvider } from "../../src/lib/admin-branding-context";
import type { ContentItem, RevisionListItem, SwitcherSite } from "../../src/lib/api";
import { AuthProviderProvider } from "../../src/lib/auth-provider-context";
import { untilStill } from "../utils/animation";
import { FITS, layoutOverflow } from "../utils/layout";
import { render } from "../utils/render";

/**
 * The rest of the custom screens the admin UI standard lists without layout tests: the revision
 * history panel, the providers-only sign-in on the admin host, the site switcher opened from the
 * collapsed sidebar, and the landing page entry picker. Each must fit a 360, 768, 1280 and 1920px
 * screen in both directions, with long content, and never scroll the window sideways.
 */

const api = vi.hoisted(() => ({
	fetchRevisions: vi.fn(),
	fetchAuthMode: vi.fn(),
	fetchSwitcherSites: vi.fn(),
	switchToSite: vi.fn(),
	fetchManifest: vi.fn(),
	fetchCollections: vi.fn(),
	fetchContentList: vi.fn(),
}));
vi.mock("../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../src/lib/api")),
	...api,
}));
vi.mock("../../src/lib/api/current-user.js", () => ({
	useCurrentUser: () => ({ data: { id: "user_1", email: "a@example.com", role: 50 } }),
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	useNavigate: () => vi.fn(),
}));

Object.defineProperty(window, "PublicKeyCredential", {
	value: function PublicKeyCredential() {},
	writable: true,
});

const { LoginPage } = await import("../../src/components/LoginPage");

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
const longName = "Priya Venkataramana Subramanian";

function revision(index: number): RevisionListItem {
	const date = new Date(2026, 9, 14 - index, 9, 30).toISOString();
	return {
		id: `rev-${index}`,
		collection: "posts",
		entryId: "entry-1",
		data: { title: longTitle },
		authorId: `u-${index}`,
		author: { id: `u-${index}`, name: `${longName} ${index}` },
		createdAt: date.replace("T", " ").slice(0, 19),
	};
}

const sites: SwitcherSite[] = [
	{
		id: "site-a",
		name: "Machani Group Holdings and Diversified Industries",
		orgId: "o",
		orgName: "Machani Group Holdings and Diversified Industries International",
		role: 50,
		url: "https://www.machanigroup-holdings-international-example.com",
	},
	{
		id: "site-b",
		name: "Svasa Homes Residential Developments",
		orgId: "o",
		orgName: "Machani Group Holdings and Diversified Industries International",
		role: 40,
		url: "https://svasa-homes-residential-developments.example",
	},
	{ id: "site-c", name: "Azara Beach House", orgId: "p", orgName: "Azara", role: 50, url: null },
];

function entry(index: number): ContentItem {
	return {
		id: `page-${index}`,
		type: "pages",
		slug: `a-very-long-slug-for-the-landing-page-entry-number-${index}`,
		status: index % 2 ? "draft" : "published",
		locale: "en",
		translationGroup: `grp-${index}`,
		data: { title: `${longTitle} ${index}` },
		authorId: null,
		primaryBylineId: null,
		createdAt: "2026-01-01T00:00:00Z",
		updatedAt: "2026-01-01T00:00:00Z",
		publishedAt: "2026-01-01T00:00:00Z",
		scheduledAt: null,
		liveRevisionId: null,
		draftRevisionId: null,
	};
}

const collections = {
	pages: {
		label: "Pages and landing pages for every campaign",
		labelSingular: "Page",
		supports: ["revisions"],
		hasSeo: false,
		titleField: "title",
		fields: { title: { kind: "string", label: "Title" } },
	},
};

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchRevisions.mockResolvedValue({
		items: Array.from({ length: 8 }, (_, index) => revision(index)),
		total: 8,
	});
	api.fetchAuthMode.mockResolvedValue({ authMode: "passkey", providersOnly: true });
	api.fetchSwitcherSites.mockResolvedValue(sites);
	api.fetchManifest.mockResolvedValue({ collections, i18n: undefined });
	api.fetchCollections.mockResolvedValue([
		{ slug: "pages", label: collections.pages.label, labelSingular: "Page" },
	]);
	api.fetchContentList.mockResolvedValue({
		items: Array.from({ length: 12 }, (_, index) => entry(index)),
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

/**
 * The revisions section of the settings panel beside the editor: a column of its own on wide
 * screens, full width below. The section pads its content, which the trigger reaches into.
 */
function SettingsColumn({ width, children }: { width: number; children: React.ReactNode }) {
	return (
		<div data-testid="column" className={width < 1024 ? "w-full" : "w-72"}>
			<div className="p-4">{children}</div>
		</div>
	);
}

const providers = {
	google: {
		id: "google",
		label: "Google",
		LoginButton: ({ label }: { label?: string }) => <a href="/oauth/google">{label ?? "Google"}</a>,
	},
	entra: {
		id: "entra",
		label: "Microsoft Entra ID",
		LoginButton: ({ label }: { label?: string }) => <a href="/oauth/entra">{label ?? "Entra"}</a>,
	},
};

describe("the remaining custom screens fit every screen", () => {
	it.each(CASES)("revision history panel at %ix%i (%s)", async (width, height, dir) => {
		await page.viewport(width, height);
		document.documentElement.dir = dir;
		const screen = await render(
			<SettingsColumn width={width}>
				<RevisionHistory collection="posts" entryId="entry-1" />
			</SettingsColumn>,
		);
		await screen.getByRole("button", { name: /^Revisions/ }).click();
		await expect.element(screen.getByText(`${longName} 7`, { exact: true })).toBeInTheDocument();
		const column = screen.getByTestId("column").element();
		expectOnScreen(column, width);
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(CASES)("providers-only sign-in at %ix%i (%s)", async (width, height, dir) => {
		await page.viewport(width, height);
		document.documentElement.dir = dir;
		const screen = await render(
			<AdminBrandingProvider
				adminBranding={{
					siteName: "Machani Group",
					loginLogos: [
						{ src: "/a.svg", name: "Machani Group" },
						{ src: "/b.svg", name: "Svasa Life" },
					],
				}}
			>
				<AuthProviderProvider authProviders={providers}>
					<LoginPage />
				</AuthProviderProvider>
			</AdminBrandingProvider>,
		);
		const button = screen.getByRole("link", { name: "Continue with Microsoft Entra ID" });
		await expect.element(button).toBeVisible();
		expectOnScreen(button.element(), width);
		expect(layoutOverflow(screen.container)).toEqual(FITS);
	});

	it.each(CASES)(
		"site switcher from the collapsed sidebar at %ix%i (%s)",
		async (width, height, dir) => {
			await page.viewport(width, height);
			document.documentElement.dir = dir;
			const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
			const screen = await render(
				<QueryClientProvider client={queryClient}>
					<Sidebar.Provider defaultOpen={false}>
						<Sidebar.Trigger />
						<Sidebar>
							<Sidebar.Header>
								<SiteSwitcher currentSiteId="site-a" brandName="Machani Group" />
							</Sidebar.Header>
						</Sidebar>
					</Sidebar.Provider>
				</QueryClientProvider>,
			);
			if (width < 768) await screen.getByRole("button", { name: /sidebar/i }).click();
			const trigger = screen.getByRole("button", { name: /^Switch site, current: Machani/ });
			await trigger.click();
			const menu = screen.getByRole("menu");
			await expect.element(menu.getByRole("menuitem", { name: /Svasa Homes/ })).toBeVisible();
			await untilStill();
			expectOnScreen(menu.element(), width);
			expect(layoutOverflow(menu.element())).toEqual(FITS);
		},
	);

	it.each(CASES)("landing page entry picker at %ix%i (%s)", async (width, height, dir) => {
		await page.viewport(width, height);
		document.documentElement.dir = dir;
		const screen = await render(<LandingPageSetting value={null} onChange={() => {}} canChange />, {
			wrapper: Toasty,
		});
		await screen.getByRole("button", { name: "Choose entry" }).click();
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog.getByText(`${longTitle} 11`)).toBeVisible();
		await untilStill();
		expectOnScreen(dialog.element(), width);
		// The close button sits in the dialog's padding, at its corner.
		const box = dialog.element().getBoundingClientRect();
		const close = screen.getByRole("button", { name: "Close" }).element().getBoundingClientRect();
		expect(close.left).toBeGreaterThanOrEqual(box.left);
		expect(close.right).toBeLessThanOrEqual(box.right);
		for (const section of [...dialog.element().children].slice(1)) {
			expect(layoutOverflow(section)).toEqual(FITS);
		}
	});
});
