import { appendFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Page, TestInfo } from "@playwright/test";

import { AdminPage, expect, test, type ServerInfo } from "../fixtures";

/**
 * The admin layout suite: every admin route at phone, tablet and desktop sizes, left to right
 * and right to left, light and dark, with long seeded content.
 *
 * On every screen it checks that:
 * - the window never scrolls (document.scrollingElement.scrollHeight equals clientHeight); long
 *   content scrolls inside its own region,
 * - nothing scrolls sideways, and on phones no table sits in a box that scrolls it sideways,
 * - visible interactive elements and headings don't overlap each other,
 * - text containers don't clip or overflow their text, unless they truncate it on purpose
 *   (text-overflow: ellipsis) and say it in full in a title,
 * - no interactive element or text box is partly cut off (by more than 4px) by a box that clips
 *   it, or sideways by a region that scrolls sideways,
 * - a row of actions has at most one solid (primary or danger) button, and every icon-only
 *   control has a label (aria-label, aria-labelledby or title),
 * - no select, date, time or file input is the browser's own control, and no select shows its
 *   chosen value in the placeholder colour,
 * - the drawn controls on one line of a row share their top and height, and a list page's filter
 *   bar uses one control height (36px, 40px on phones),
 * - a wrapping row of controls doesn't leave one control alone on its last line,
 * - no field's placeholder and no select's value is cut off,
 * - the items of a grid row share their row's top edge, each column keeps one start edge, and
 *   the gaps between items are equal,
 * - on phones, tap targets are at least 40x40 px.
 *
 * Modes:
 * - default (smoke): every route at 375x667 (LTR, light) and 1280x800 (RTL, dark),
 * - LAYOUT_SUITE=full: every route at all six sizes, in both directions and both themes,
 * - LAYOUT_SUITE_ROUTES=/settings,/content/$collection: only these router paths,
 * - LAYOUT_SUITE_ROUTES=chunk:2/4: the second of four even slices of the router's paths, in
 *   router order, so parallel CI jobs can split the full mode by route (see "Sharding" below),
 * - LAYOUT_SUITE_SCREENSHOTS=1: attach a screenshot of every screen to the report, as the
 *   reference for visual review (a failing screen always attaches one),
 * - LAYOUT_SUITE_DEBUG=1: print every screen's problems, passing or not; a file path instead of 1
 *   appends them to that file.
 *
 * Phones run as touch devices (isMobile, hasTouch) and tablets with touch, so coarse-pointer
 * styles apply as they do on a device. Run the admin's CSS build first (pnpm build, or the admin
 * package's test script, which rebuilds dist/styles.css).
 *
 * Sharding: every combination is its own test and the file runs in parallel mode, so
 * playwright's --shard splits the suite evenly across jobs, and --workers across processes (each
 * worker seeds the server once; the seed is idempotent). For the full mode (about 1,400 tests,
 * close to an hour on one worker), split it across jobs either way, and rebuild the admin CSS in
 * each job first:
 *
 *   LAYOUT_SUITE=full pnpm exec playwright test admin-layout-suite --shard=1/4
 *   LAYOUT_SUITE=full LAYOUT_SUITE_ROUTES=chunk:1/4 pnpm exec playwright test admin-layout-suite
 *
 * The routes come from packages/admin/src/router.tsx: a route added there without a way to open
 * it here fails "every admin route is covered". The fixture is a single-site deployment, so the
 * organization page opens a mocked organization, and MULTISITE_SCREENS adds the screens only a
 * site of a multi-site deployment shows (a person's permissions panel, the plugin Store tab).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROUTER = resolve(__dirname, "../../packages/admin/src/router.tsx");
const ROUTER_PATH_PATTERN = /^\s*path:\s*"([^"]+)"/gm;

/** Every path the admin router declares, in the order it declares them. */
function routerPaths(): string[] {
	const source = readFileSync(ROUTER, "utf8");
	return Array.from(source.matchAll(ROUTER_PATH_PATTERN), (match) => match[1]!);
}

/** Routes outside the signed-in admin shell, and the catch-all 404. Each says why. */
const NOT_IN_SHELL: Record<string, string> = {
	"/setup": "the setup wizard, only before setup",
	"/login": "signed out",
	"/login/magic-link": "signed out, needs a link token",
	"/signup": "signed out",
	"/invite/accept": "signed out, needs an invite token",
	"/device": "device authorization, needs a device code",
	$: "the 404 page",
};

/** Routes that need data the e2e fixture doesn't have. Each says why. */
const NEEDS_EXTERNAL_DATA: Record<string, string> = {
	"/plugins/marketplace/$pluginId":
		"a marketplace listing (mock marketplace only in marketplace.spec)",
	"/plugins/registry/$publisher/$slug": "a registry listing",
	"/themes/marketplace/$themeId": "a theme marketplace listing",
};

/** The organization the suite answers itself when the fixture has none (it is a single-site deployment). */
const MOCK_ORG_ID = "org-layout-suite";
const MOCK_SITE_ID = "site-layout-suite";

/**
 * Screens of a multi-site admin that the single-site fixture can't show by itself. Each runs with
 * the manifest answered as a site of a multi-site deployment and the organization APIs mocked
 * (mockMultiSite), at the same sizes and checks as the router's paths. `route` is the router path
 * the screen belongs to, for LAYOUT_SUITE_ROUTES and the list-or-dashboard rule.
 */
const MULTISITE_SCREENS: Array<{
	name: string;
	route: string;
	url: string;
	interact?: (page: Page) => Promise<void>;
}> = [
	{
		name: "/users with a person's access open",
		route: "/users",
		url: "/users",
		interact: async (page) => {
			await page.locator("main").getByRole("button", { name: "Dev Admin" }).first().click();
			await page.getByRole("dialog").getByRole("combobox").first().waitFor();
		},
	},
	{ name: "/users?tab=invitations", route: "/users", url: "/users?tab=invitations" },
	{ name: "/users?tab=roles", route: "/users", url: "/users?tab=roles" },
	{
		name: "/users with Invite people open",
		route: "/users",
		url: "/users",
		interact: async (page) => {
			await page.getByRole("button", { name: "Invite people" }).click();
			await page.getByRole("dialog").getByRole("textbox").first().waitFor();
		},
	},
	{
		name: "/plugins-manager?tab=store",
		route: "/plugins-manager",
		url: "/plugins-manager?tab=store",
	},
	{ name: "/settings (multi-site)", route: "/settings", url: "/settings" },
];

/** Long-named members, sites and grants for MOCK_ORG_ID, and a multi-site manifest when `asSite`. */
async function mockMultiSite(page: Page, asSite: boolean) {
	const json = (data: unknown) => ({
		status: 200,
		contentType: "application/json",
		body: JSON.stringify({ data }),
	});
	const me = (await (
		await page.request.get("/_emdash/api/auth/me")
	)
		.json()
		.catch(() => ({}))) as any;
	const self = me?.data ?? me;
	const members = [
		{
			userId: self?.id ?? "u-self",
			email: self?.email ?? null,
			name: self?.name ?? null,
			role: 50,
			siteRoles: [],
		},
		...Array.from({ length: 30 }, (_, index) => ({
			userId: "u-" + index,
			email:
				"member" +
				index +
				".venkataramanasubramanian@machanigroup-holdings-international.example.com",
			name:
				(index % 2 === 0 ? "Priya Venkataramana Subramanian " : "سارة عبد الرحمن الهاشمي ") + index,
			role: [10, 20, 30, 40, 50][index % 5],
			siteRoles: index % 3 === 0 ? [{ siteId: MOCK_SITE_ID, role: 40 }] : [],
		})),
	];
	const org = {
		id: MOCK_ORG_ID,
		slug: "layout-suite",
		name: "Machani Group Holdings and Diversified Industries International",
		viewerRole: 50,
		canManageMembers: true,
		canManageSites: true,
		contentLocales: null,
		sites: [
			{
				id: MOCK_SITE_ID,
				orgId: MOCK_ORG_ID,
				slug: "layout",
				name: "Acme Corporation International Holdings Website",
				databaseRef: "default",
				storageRef: null,
				status: "active",
				hostnames: ["www.acme-corporation-international-holdings-example.com"],
				primaryHostname: "www.acme-corporation-international-holdings-example.com",
				url: null,
			},
		],
		members,
		invites: Array.from({ length: 3 }, (_, index) => ({
			email:
				"invitee" +
				index +
				".venkataramanasubramanian@machanigroup-holdings-international.example.com",
			role: [10, 30, 40][index],
			createdAt: "2026-12-01T00:00:00.000Z",
			expiresAt: "2026-12-08T00:00:00.000Z",
			expired: index === 2,
			teamIds: [],
		})),
		teams: [
			{
				id: "team-1",
				orgId: MOCK_ORG_ID,
				slug: "brand",
				name: "Brand and communications",
				memberIds: [],
			},
		],
		roles: [
			{
				id: "role-1",
				orgId: MOCK_ORG_ID,
				slug: "careers-editor",
				name: "Careers and announcements editor",
				description: null,
				grants: [{ collection: "posts", actions: ["view", "edit"] }],
				media: "none",
				settings: "none",
				assignments: [
					{
						id: "as-1",
						roleId: "role-1",
						siteId: MOCK_SITE_ID,
						userId: members[0]!.userId,
						teamId: null,
					},
				],
			},
		],
		inviteEmail: false,
		resourceAccess: true,
	};
	await page.route(new RegExp("/_emdash/api/multisite/orgs/" + MOCK_ORG_ID + "$"), (route) =>
		route.fulfill(json(org)),
	);
	await page.route(/\/_emdash\/api\/multisite\/roles$/, (route) =>
		route.fulfill(
			json({
				items: [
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
					description:
						"Reads, writes and publishes the company's long-titled international content.",
					emdashRole,
					emdashRoleName: name,
					scopes: ["site"],
					grantable: key !== "group_admin",
				})),
			}),
		),
	);
	await page.route(
		new RegExp("/_emdash/api/multisite/orgs/" + MOCK_ORG_ID + "/collections$"),
		(route) =>
			route.fulfill(json({ items: [{ slug: "posts", label: "Posts", siteIds: [MOCK_SITE_ID] }] })),
	);
	await page.route(new RegExp("/_emdash/api/multisite/orgs/" + MOCK_ORG_ID + "/access"), (route) =>
		route.fulfill(
			json({
				items: [
					{
						object: "collection:" + MOCK_SITE_ID + "/posts",
						relation: "editor",
						subject: "user:" + members[0]!.userId,
						siteId: MOCK_SITE_ID,
						createdBy: null,
						createdAt: "2026-12-01T00:00:00.000Z",
					},
				],
			}),
		),
	);
	if (!asSite) return;
	await page.route(
		new RegExp("/_emdash/api/multisite/plugin-store/sites/" + MOCK_SITE_ID + "$"),
		(route) =>
			route.fulfill(
				json({
					site: { id: MOCK_SITE_ID, name: org.sites[0]!.name },
					canManageStore: true,
					tokenConfigured: true,
					lastCheck: null,
					items: [],
				}),
			),
	);
	await page.route(/\/_emdash\/api\/manifest$/, async (route) => {
		const response = await route.fetch();
		const body = (await response.json()) as any;
		(body.data ?? body).multiSite = { siteId: MOCK_SITE_ID, orgId: MOCK_ORG_ID };
		await route.fulfill({ response, body: JSON.stringify(body) });
	});
}

/** Router paths that hold a whole list or dashboard: their own region scrolls, never the window. */
const LIST_OR_DASHBOARD =
	/^\/$|^\/(content\/\$collection|media|comments|users|bylines|redirects|menus|sections|widgets|people|organizations|releases|calendar|for-me|reviews|content-types|taxonomies|plugins-manager|settings)/;

const SCREENS = [
	{ width: 375, height: 667 },
	{ width: 390, height: 844 },
	{ width: 430, height: 932 },
	{ width: 768, height: 1024 },
	{ width: 1280, height: 800 },
	{ width: 1440, height: 900 },
] as const;

type Screen = (typeof SCREENS)[number];
type Variant = { screen: Screen; dir: "ltr" | "rtl"; theme: "light" | "dark" };

const FULL = process.env.LAYOUT_SUITE === "full";
const ROUTES = process.env.LAYOUT_SUITE_ROUTES?.trim();
const CHUNK = ROUTES?.match(/^chunk:(\d+)\/(\d+)$/);
const ONLY = CHUNK ? undefined : ROUTES?.split(",").map((path) => path.trim());

/** The paths of LAYOUT_SUITE_ROUTES=chunk:k/n: the k-th of n even slices, in router order. */
function chunkOf(paths: string[]): string[] {
	if (!CHUNK) return paths;
	const index = Number(CHUNK[1]);
	const total = Number(CHUNK[2]);
	if (total < 1 || index < 1 || index > total) {
		throw new Error("LAYOUT_SUITE_ROUTES=chunk:k/n needs 1 <= k <= n, got " + ROUTES);
	}
	const size = Math.ceil(paths.length / total);
	return paths.slice((index - 1) * size, index * size);
}
const SCREENSHOTS = process.env.LAYOUT_SUITE_SCREENSHOTS === "1";

const VARIANTS: Variant[] = FULL
	? SCREENS.flatMap((screen) =>
			(["ltr", "rtl"] as const).flatMap((dir) =>
				(["light", "dark"] as const).map((theme) => ({ screen, dir, theme })),
			),
		)
	: [
			{ screen: SCREENS[0], dir: "ltr", theme: "light" },
			{ screen: SCREENS[4], dir: "rtl", theme: "dark" },
		];

/**
 * Screens that fail today, by router path and check, so the suite is green on main while still
 * failing the moment any other route regresses. Each entry runs as an expected failure: when it
 * is fixed, the test reports it and the entry has to go. An unsteady entry, one that fails on
 * some runs and not others, instead leaves its checks out of the assertion (and notes what they
 * Each names the issue that tracks it.
 */
const KNOWN_FAILURES: Record<string, { checks: Check[]; only?: Device; why: string }> = {};

type Device = "phones" | "tablets" | "desktops";

/** Phones are narrower than 768, tablets from 768 up to 1024, desktops 1024 and up. */
function deviceOf(width: number): Device {
	return width < 768 ? "phones" : width < 1024 ? "tablets" : "desktops";
}

type Check =
	| "window"
	| "sideways"
	| "overlap"
	| "clipping"
	| "partly hidden"
	| "one primary"
	| "icon labels"
	| "native controls"
	| "grey values"
	| "same size"
	| "orphans"
	| "cut-off placeholders"
	| "alignment"
	| "tap targets"
	| "bidi";

const LONG_TITLE =
	"How the Machani Group moved forty-two company websites, their redirects and every custom field without losing a single comment";
const RTL_TITLE = "دليل شامل لإعادة تصميم صفحات الشركات مع الحفاظ على جميع الروابط والتعليقات";
const SEED_MARK = "layout-suite";
const SEED_ROWS = 36;

interface Params {
	collection: string;
	id?: string;
	taxonomy?: string;
	menu?: string;
	section?: string;
	contentType: string;
	orgId?: string;
	pluginId?: string;
	pluginSettingsId?: string;
	pluginPage?: string;
}

function apiHeaders(serverInfo: ServerInfo) {
	return {
		"Content-Type": "application/json",
		Authorization: "Bearer " + serverInfo.token,
		"X-EmDash-Request": "1",
		Origin: serverInfo.baseUrl,
	};
}

async function getJson(serverInfo: ServerInfo, path: string): Promise<any> {
	const response = await fetch(serverInfo.baseUrl + path, { headers: apiHeaders(serverInfo) });
	if (!response.ok) return undefined;
	return response.json().catch(() => undefined);
}

async function postJson(serverInfo: ServerInfo, path: string, body: unknown): Promise<any> {
	const response = await fetch(serverInfo.baseUrl + path, {
		method: "POST",
		headers: apiHeaders(serverInfo),
		body: JSON.stringify(body),
	});
	return response.json().catch(() => undefined);
}

/** Many posts with long English and Arabic titles, a long menu and long terms. Runs once per server. */
async function seed(serverInfo: ServerInfo) {
	const existing = await getJson(serverInfo, "/_emdash/api/content/posts?limit=100");
	const items: Array<{ slug?: string }> = existing?.data?.items ?? [];
	if (!items.some((item) => item.slug?.startsWith(SEED_MARK))) {
		for (let index = 0; index < SEED_ROWS; index++) {
			await postJson(serverInfo, "/_emdash/api/content/posts", {
				data: { title: (index % 2 === 0 ? LONG_TITLE : RTL_TITLE) + " " + index },
				slug: SEED_MARK + "-" + index,
			});
		}
	}
	const menus = await getJson(serverInfo, "/_emdash/api/menus");
	if (
		!(menus?.data?.items ?? menus?.data ?? []).some?.(
			(menu: { name: string }) => menu.name === SEED_MARK,
		)
	) {
		await postJson(serverInfo, "/_emdash/api/menus", { name: SEED_MARK, label: LONG_TITLE });
	}
	const taxonomies = await getJson(serverInfo, "/_emdash/api/taxonomies");
	const taxonomy = (taxonomies?.data?.taxonomies ?? taxonomies?.data ?? [])[0];
	if (taxonomy?.name) {
		for (const [index, label] of [LONG_TITLE, RTL_TITLE].entries()) {
			await postJson(serverInfo, "/_emdash/api/taxonomies/" + taxonomy.name + "/terms", {
				slug: SEED_MARK + "-" + index,
				label,
			});
		}
	}
}

/** Values for the router's path parameters, read from the seeded server. */
async function resolveParams(serverInfo: ServerInfo): Promise<Params> {
	const [taxonomies, sections, orgs, manifest] = await Promise.all([
		getJson(serverInfo, "/_emdash/api/taxonomies"),
		getJson(serverInfo, "/_emdash/api/sections"),
		getJson(serverInfo, "/_emdash/api/multisite/orgs"),
		getJson(serverInfo, "/_emdash/api/manifest"),
	]);
	const first = (value: any) => (Array.isArray(value) ? value[0] : undefined);
	const plugins: Record<string, any> = manifest?.data?.plugins ?? manifest?.plugins ?? {};
	// The Webhooks plugin is a real plugin, so its pages are the ones opened when it's installed.
	const byPreference = Object.entries(plugins).toSorted(
		([a], [b]) => Number(b === "webhook-notifier") - Number(a === "webhook-notifier"),
	);
	const withPage = byPreference.find(([, plugin]) => plugin?.adminPages?.length);
	const withSettings = byPreference.find(
		([, plugin]) => plugin?.settingsSchema || plugin?.hasSettings,
	);
	return {
		collection: "posts",
		id: serverInfo.contentIds.posts?.[0],
		taxonomy: first(taxonomies?.data?.taxonomies ?? taxonomies?.data)?.name,
		menu: SEED_MARK,
		section: first(sections?.data?.items ?? sections?.data)?.slug,
		contentType: "posts",
		orgId: first(orgs?.data?.items ?? orgs?.data?.organizations ?? orgs?.data)?.id ?? MOCK_ORG_ID,
		pluginId: withPage?.[0],
		pluginPage: withPage?.[1]?.adminPages?.[0]?.path,
		pluginSettingsId: withSettings?.[0] ?? withPage?.[0],
	};
}

/** The URL (under /_emdash/admin) that opens a router path, or why it can't be opened. */
function urlFor(path: string, params: Params): { url: string } | { skip: string } {
	const fill: Record<string, string | undefined> = {
		"/content/$collection": "/content/" + params.collection,
		"/content/$collection/new": "/content/" + params.collection + "/new",
		"/content/$collection/$id": params.id && "/content/" + params.collection + "/" + params.id,
		"/content-types/$slug": "/content-types/" + params.contentType,
		"/taxonomies/$taxonomy": params.taxonomy && "/taxonomies/" + params.taxonomy,
		"/menus/$name": params.menu && "/menus/" + params.menu,
		"/sections/$slug": params.section && "/sections/" + params.section,
		"/organizations/$orgId": params.orgId && "/organizations/" + params.orgId,
		"/plugins-manager/$pluginId/settings":
			params.pluginSettingsId && "/plugins-manager/" + params.pluginSettingsId + "/settings",
		"/plugins/$pluginId/$":
			params.pluginId && "/plugins/" + params.pluginId + (params.pluginPage ?? "/"),
	};
	if (path in fill) {
		const url = fill[path];
		return url ? { url } : { skip: "no " + path + " in the fixture" };
	}
	if (path.includes("$")) return { skip: "no value for the parameters of " + path };
	return { url: path };
}

/** Opens a screen in the variant's direction and theme, signed in. */
async function open(
	page: Page,
	url: string,
	variant: Variant,
	serverInfo: ServerInfo,
	asSite = false,
) {
	const admin = new AdminPage(page);
	// Signs in without waiting for the sidebar, which is a drawer on phones.
	await page.goto("/_emdash/api/setup/dev-bypass?redirect=/_emdash/api/auth/me");
	await page.waitForURL((next) => next.pathname === "/_emdash/api/auth/me", { timeout: 30_000 });
	await page.request.post("/_emdash/api/auth/me", {
		headers: { "X-EmDash-Request": "1" },
		data: { action: "dismissWelcome" },
	});
	await page.context().addCookies([
		{
			name: "emdash-locale",
			value: variant.dir === "rtl" ? "ar" : "en",
			url: serverInfo.baseUrl + "/_emdash",
		},
	]);
	await page.addInitScript((theme) => {
		try {
			localStorage.setItem("emdash-theme", theme);
		} catch {}
	}, variant.theme);
	await page.emulateMedia({ colorScheme: variant.theme });
	await page.setViewportSize(variant.screen);
	if (asSite || url.includes(MOCK_ORG_ID)) await mockMultiSite(page, asSite);
	await page.goto("/_emdash/admin" + (url === "/" ? "" : url));
	await admin.waitForHydration();
	// Hydrated: the header's buttons answer (the sidebar is a drawer on phones, so it can't be the signal).
	await page.waitForFunction(
		() => document.querySelectorAll("header button, main button, main a[href]").length > 0,
		undefined,
		{ timeout: 20_000 },
	);
	await admin.dismissOnboardingModal();
	await admin.waitForLoading();
	// Spinners and skeletons go before the layout is measured.
	await page
		.waitForFunction(
			() => !document.querySelector('.animate-spin, [aria-busy="true"]'),
			undefined,
			{
				timeout: 15_000,
			},
		)
		.catch(() => {});
	await expect(page.locator("html")).toHaveAttribute("dir", variant.dir);
	// Animations and transitions finish before anything is measured.
	// Endless ones (a caret, a spinner) never finish, so they're left out and the wait is capped.
	await page.evaluate(() =>
		Promise.race([
			Promise.all(
				document
					.getAnimations()
					.filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
					.map((animation) => animation.finished.catch(() => {})),
			),
			new Promise((done) => setTimeout(done, 3_000)),
		]),
	);
	// A screen that redirects once it has loaded (a registry without a source, say) settles first.
	await page.waitForLoadState("load");
	// Web fonts settle before anything is measured: the admin's fonts load by unicode-range (the
	// Arabic subset only once RTL text renders), and text measured in the fallback font has other
	// widths and line heights, so a screen would pass or fail depending on when its font arrived.
	// (Returns nothing: Playwright can't serialize the FontFaceSet document.fonts.ready gives.)
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
}

/** Every layout problem on the screen, by check. */
function measure(page: Page, phone: boolean) {
	return page.evaluate((onPhone) => {
		const viewport = { width: window.innerWidth, height: window.innerHeight };
		const problems: Record<string, string[]> = {
			window: [],
			sideways: [],
			overlap: [],
			clipping: [],
			"partly hidden": [],
			"one primary": [],
			"icon labels": [],
			"native controls": [],
			"grey values": [],
			"same size": [],
			orphans: [],
			"cut-off placeholders": [],
			alignment: [],
			"tap targets": [],
			bidi: [],
		};
		const describe = (element: Element) => {
			const label =
				element.getAttribute("aria-label") ||
				element.getAttribute("title") ||
				(element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
			const id = element.getAttribute("data-testid");
			return (
				element.tagName.toLowerCase() +
				(id ? "[" + id + "]" : "") +
				(label ? ' "' + label + '"' : "")
			);
		};
		const visible = (element: Element) => {
			const box = element.getBoundingClientRect();
			if (box.width <= 1 || box.height <= 1) return false;
			if (
				box.bottom <= 0 ||
				box.right <= 0 ||
				box.top >= viewport.height ||
				box.left >= viewport.width
			)
				return false;
			const style = getComputedStyle(element);
			if (style.visibility === "hidden" || Number(style.opacity) === 0) return false;
			if (element.closest('[aria-hidden="true"], [inert]')) return false;
			// Clipped away by a region that scrolls or clips it.
			for (let box2 = element.parentElement; box2; box2 = box2.parentElement) {
				const overflow = getComputedStyle(box2);
				if (/hidden|clip|auto|scroll/.test(overflow.overflowX + overflow.overflowY)) {
					const outer = box2.getBoundingClientRect();
					if (
						box.bottom <= outer.top ||
						box.top >= outer.bottom ||
						box.right <= outer.left ||
						box.left >= outer.right
					)
						return false;
				}
			}
			return true;
		};

		const scroller = document.scrollingElement!;
		if (scroller.scrollHeight > scroller.clientHeight) {
			problems.window!.push(
				"the window scrolls down by " + (scroller.scrollHeight - scroller.clientHeight) + "px",
			);
		}
		if (scroller.scrollWidth > scroller.clientWidth) {
			problems.sideways!.push(
				"the window scrolls sideways by " + (scroller.scrollWidth - scroller.clientWidth) + "px",
			);
		}
		const main = document.querySelector("main");
		if (
			main &&
			main.scrollWidth > main.clientWidth + 1 &&
			/auto|scroll/.test(getComputedStyle(main).overflowX)
		) {
			problems.sideways!.push(
				"the main region scrolls sideways by " + (main.scrollWidth - main.clientWidth) + "px",
			);
		}
		if (onPhone) {
			for (const table of document.querySelectorAll("table")) {
				if (!visible(table)) continue;
				for (let box = table.parentElement; box; box = box.parentElement) {
					if (
						/auto|scroll/.test(getComputedStyle(box).overflowX) &&
						box.scrollWidth > box.clientWidth + 1
					) {
						problems.sideways!.push(
							describe(table) +
								" scrolls sideways by " +
								(box.scrollWidth - box.clientWidth) +
								"px",
						);
						break;
					}
				}
			}
		}

		const INTERACTIVE =
			'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="tab"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="combobox"]';
		const interactive = [...document.querySelectorAll(INTERACTIVE)].filter(visible);
		const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].filter(visible);

		// The part of an element's box its clipping and scrolling ancestors leave visible: a row
		// half scrolled out of a card's body only shows, and only overlaps, inside that body.
		const shownRect = (element: Element) => {
			const rect = element.getBoundingClientRect();
			let left = rect.left;
			let top = rect.top;
			let right = rect.right;
			let bottom = rect.bottom;
			for (let box = element.parentElement; box; box = box.parentElement) {
				const overflow = getComputedStyle(box);
				if (!/hidden|clip|auto|scroll/.test(overflow.overflowX + overflow.overflowY)) continue;
				const outer = box.getBoundingClientRect();
				left = Math.max(left, outer.left);
				top = Math.max(top, outer.top);
				right = Math.min(right, outer.right);
				bottom = Math.min(bottom, outer.bottom);
			}
			return {
				left,
				top,
				right: Math.max(left, right),
				bottom: Math.max(top, bottom),
				width: Math.max(0, right - left),
				height: Math.max(0, bottom - top),
			};
		};

		// Overlap: two boxes that aren't nested, cover each other by more than 2px each way.
		// Only boxes that show at their own centre: one scrolled under a sticky footer doesn't count.
		const onTop = (element: Element) => {
			const box = shownRect(element);
			const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
			return !!hit && (element.contains(hit) || hit.contains(element));
		};
		const boxes = [...interactive, ...headings]
			.filter(onTop)
			.filter(
				(element) =>
					!element.closest(
						'[role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-sonner-toaster]',
					),
			);
		const stuckOf = (element: Element) => {
			for (let box: Element | null = element; box; box = box.parentElement)
				if (/sticky|fixed/.test(getComputedStyle(box).position)) return box;
			return null;
		};
		const seen = new Set<string>();
		for (let i = 0; i < boxes.length; i++) {
			for (let j = i + 1; j < boxes.length; j++) {
				const a = boxes[i]!;
				const b = boxes[j]!;
				if (a.contains(b) || b.contains(a)) continue;
				// Content scrolls under a sticky or fixed bar (a pagination footer) by design.
				if (stuckOf(a) !== stuckOf(b)) continue;
				const ra = shownRect(a);
				const rb = shownRect(b);
				const across = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
				const down = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
				if (across > 2 && down > 2) {
					// Only boxes that both show at the overlap: one under a sticky header doesn't count.
					const x = Math.max(ra.left, rb.left) + across / 2;
					const y = Math.max(ra.top, rb.top) + down / 2;
					const top = document.elementFromPoint(x, y);
					if (top && !a.contains(top) && !b.contains(top) && !top.contains(a) && !top.contains(b))
						continue;
					const key = describe(a) + " / " + describe(b);
					if (!seen.has(key)) problems.overlap!.push(key);
					seen.add(key);
				}
			}
		}

		// Clipping: a box whose own text is wider or taller than the box.
		for (const element of document.querySelectorAll<HTMLElement>("body *")) {
			if (
				/^(INPUT|TEXTAREA|SELECT|svg|path|PRE|CODE|IMG|VIDEO|CANVAS|IFRAME)$/i.test(element.tagName)
			)
				continue;
			if (element.closest(".cm-editor, .ProseMirror, [contenteditable], pre")) continue;
			const ownText = [...element.childNodes].some(
				(node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0,
			);
			if (!ownText) continue;
			const style = getComputedStyle(element);
			if (style.display === "inline" || style.display === "contents") continue;
			if (!visible(element)) continue;
			const wide = element.scrollWidth > element.clientWidth + 1;
			const tall =
				element.scrollHeight > element.clientHeight + 1 && !/auto|scroll/.test(style.overflowY);
			if (!wide && !tall) continue;
			if (/auto|scroll/.test(style.overflowX) && !tall) continue;
			const truncated =
				(style.textOverflow === "ellipsis" || Number(style.webkitLineClamp) > 0) &&
				!!element.closest("[title]");
			if (truncated) continue;
			problems.clipping!.push(
				describe(element) + (wide ? " overflows sideways" : " is cut off below"),
			);
		}

		// Partly hidden: an interactive element or a text box whose text, icons or field box a
		// clipping ancestor cuts off by more than 4px (the visible() filter above only drops ones it hides completely). Sideways,
		// any clipping or scrolling ancestor counts: a column cut off at the edge of a region that
		// scrolls sideways can't be reached either. Downwards, only one that clips (hidden or clip)
		// counts, up to the nearest region that scrolls: content scrolled under a region's lower
		// edge is meant to be there.
		const textBoxes = [...document.querySelectorAll<HTMLElement>("body *")].filter((element) => {
			if (/^(svg|path|PRE|CODE|IMG|VIDEO|CANVAS|IFRAME)$/i.test(element.tagName)) return false;
			const display = getComputedStyle(element).display;
			if (display === "inline" || display === "contents") return false;
			return [...element.childNodes].some(
				(node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0,
			);
		});
		// What the element paints: its text and icons, or its own box for a field (whose border
		// shows). A tap target's padding that a tab strip clips hides nothing.
		const painted = (element: Element) => {
			if (/^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) return element.getBoundingClientRect();
			const rects: DOMRect[] = [];
			const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				// Text that is hidden on purpose (a screen-reader-only label) paints nothing.
				if (!(node.textContent ?? "").trim() || !node.parentElement || !visible(node.parentElement))
					continue;
				const range = document.createRange();
				range.selectNodeContents(node);
				let rect = range.getBoundingClientRect();
				// Text an ellipsis truncates on purpose paints only inside the box that truncates it;
				// the range still measures the whole string, which runs past that box (and, in a
				// right-to-left page, past the card's edge for a left-to-right sentence).
				for (let box: Element | null = node.parentElement; box; box = box.parentElement) {
					const style = getComputedStyle(box);
					if (style.textOverflow === "ellipsis" || Number(style.webkitLineClamp) > 0) {
						const edge = box.getBoundingClientRect();
						const left = Math.max(rect.left, edge.left);
						const top = Math.max(rect.top, edge.top);
						const right = Math.min(rect.right, edge.right);
						const bottom = Math.min(rect.bottom, edge.bottom);
						rect = new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
						break;
					}
					if (box === element) break;
				}
				rects.push(rect);
			}
			for (const icon of element.querySelectorAll("svg, img"))
				if (visible(icon)) rects.push(icon.getBoundingClientRect());
			const shown = rects.filter((rect) => rect.width > 0 && rect.height > 0);
			if (shown.length === 0) return element.getBoundingClientRect();
			return new DOMRect(
				Math.min(...shown.map((rect) => rect.left)),
				Math.min(...shown.map((rect) => rect.top)),
				Math.max(...shown.map((rect) => rect.right)) - Math.min(...shown.map((rect) => rect.left)),
				Math.max(...shown.map((rect) => rect.bottom)) - Math.min(...shown.map((rect) => rect.top)),
			);
		};
		for (const element of new Set([...interactive, ...textBoxes.filter(visible)])) {
			if (element.closest(".cm-editor, .ProseMirror, [contenteditable]")) continue;
			// A field without a border of its own shows only inside the group that draws one.
			if (/^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) {
				const style = getComputedStyle(element);
				const border = ["Top", "Right", "Bottom", "Left"].reduce(
					(sum, side) =>
						sum +
						(parseFloat(style.getPropertyValue("border-" + side.toLowerCase() + "-width")) || 0),
					0,
				);
				if (border === 0) continue;
			}
			const box = painted(element);
			let sideways = true;
			let down = true;
			for (
				let box2 = element.parentElement;
				box2 && (sideways || down);
				box2 = box2.parentElement
			) {
				const style = getComputedStyle(box2);
				// A box that truncates its text on purpose, with an ellipsis, is the clipping check's call.
				if (style.textOverflow === "ellipsis" || Number(style.webkitLineClamp) > 0) break;
				const outer = box2.getBoundingClientRect();
				if (sideways && /hidden|clip|auto|scroll/.test(style.overflowX)) {
					const cut = Math.max(outer.left - box.left, box.right - outer.right);
					if (cut > 4) {
						problems["partly hidden"]!.push(
							describe(element) + " is cut off sideways by " + Math.round(cut) + "px",
						);
						break;
					}
					if (/auto|scroll/.test(style.overflowX)) sideways = false;
				}
				if (down && /hidden|clip|auto|scroll/.test(style.overflowY)) {
					if (/auto|scroll/.test(style.overflowY)) {
						down = false;
						continue;
					}
					const cut = Math.max(outer.top - box.top, box.bottom - outer.bottom);
					if (cut > 4) {
						problems["partly hidden"]!.push(
							describe(element) + " is cut off by " + Math.round(cut) + "px",
						);
						break;
					}
				}
			}
		}

		// One primary per region: at most one solid (primary or danger) Kumo button in a row of
		// actions, so the main action reads as the main action.
		const solid = interactive.filter((element) =>
			(element.getAttribute("class") ?? "").includes("bg-(--kumo-button-emphasis-bg)"),
		);
		const rowOf = (element: Element) => {
			let row = element.parentElement;
			while (row && /contents|inline/.test(getComputedStyle(row).display)) row = row.parentElement;
			return row;
		};
		const byRow = new Map<Element, Element[]>();
		for (const element of solid) {
			const row = rowOf(element);
			if (row) byRow.set(row, [...(byRow.get(row) ?? []), element]);
		}
		for (const [row, buttons] of byRow) {
			if (buttons.length > 1) {
				problems["one primary"]!.push(
					describe(row).slice(0, 60) + ": " + buttons.map(describe).join(", ") + " are all solid",
				);
			}
		}

		// Icon-only controls say what they do, in an aria-label, aria-labelledby or title.
		for (const element of interactive) {
			if (/^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) continue;
			if ((element.textContent ?? "").trim()) continue;
			if (
				element.getAttribute("aria-label")?.trim() ||
				element.getAttribute("aria-labelledby") ||
				element.getAttribute("title")?.trim() ||
				element.querySelector("img[alt]:not([alt='']), svg title")
			)
				continue;
			problems["icon labels"]!.push(describe(element) + " has no label");
		}

		// Browser-default controls: a visible select or date, time or file input the browser draws
		// itself, on pages whose other controls are Kumo's.
		for (const element of document.querySelectorAll<HTMLElement>(
			'select, input[type="date"], input[type="time"], input[type="datetime-local"], input[type="month"], input[type="week"], input[type="file"]',
		)) {
			if (!visible(element)) continue;
			if (getComputedStyle(element).appearance === "none") continue;
			problems["native controls"]!.push(describe(element) + " is the browser's own control");
		}

		// Grey values: a select that shows its chosen value ("All authors") in the placeholder
		// colour, so a usable filter looks disabled. A real placeholder (Kumo's placeholder prop)
		// sits in its own span and is left alone.
		for (const value of document.querySelectorAll<HTMLElement>(
			'[role="combobox"] [data-placeholder]',
		)) {
			if (!visible(value)) continue;
			const ownText = [...value.childNodes]
				.filter((node) => node.nodeType === Node.TEXT_NODE)
				.map((node) => node.textContent ?? "")
				.join("")
				.trim();
			if (!ownText) continue;
			problems["grey values"]!.push(
				describe(value.closest('[role="combobox"]')!) + ' shows "' + ownText + '" as a placeholder',
			);
		}

		// Rows of controls. A control is a button, link, field or select, or the group that draws a
		// single field's box (an InputGroup); only drawn ones (a background, border or ring) count
		// for sizes, since a ghost button or a link has no visible box to line up.
		const CONTROL =
			'button, a[href], input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), [role="combobox"], [role="button"]';
		const itemsOf = (row: Element): Element[] =>
			[...row.children].flatMap((child) =>
				getComputedStyle(child).display === "contents" ? itemsOf(child) : [child],
			);
		const controlOf = (item: Element) => {
			if (item.matches(CONTROL)) return item;
			if (item.querySelector("input") && item.querySelectorAll(CONTROL).length === 1) return item;
			return undefined;
		};
		// Tailwind gives every element transparent, zero-width ring shadows, which draw nothing.
		const clear = /rgba\(0, 0, 0, 0\)|transparent|\/ 0\)$/;
		const drawn = (element: Element) => {
			const style = getComputedStyle(element);
			const ring = style.boxShadow.split(/,(?![^(]*\))/).some((shadow) => {
				const [, colour = "", lengths = ""] = shadow.trim().match(/^(.*?)\s+(-?[\d.]+px.*)$/) ?? [];
				return !clear.test(colour) && /[1-9][\d.]*px/.test(lengths);
			});
			return (
				!clear.test(style.backgroundColor) ||
				ring ||
				(parseFloat(style.borderTopWidth) > 0 && !clear.test(style.borderTopColor))
			);
		};
		const linesOf = (controls: Element[]) => {
			const lines: Element[][] = [];
			for (const control of controls.toSorted(
				(a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
			)) {
				const box = control.getBoundingClientRect();
				const line = lines.find((other) => {
					const first = other[0]!.getBoundingClientRect();
					return Math.min(first.bottom, box.bottom) - Math.max(first.top, box.top) > 1;
				});
				if (line) line.push(control);
				else lines.push([control]);
			}
			return lines;
		};
		const outside = '[role="dialog"], [role="menu"], [role="listbox"], [role="tooltip"], table';
		for (const row of document.querySelectorAll<HTMLElement>("body *")) {
			const style = getComputedStyle(row);
			if (style.display !== "flex" && style.display !== "inline-flex") continue;
			if (!style.flexDirection.startsWith("row") || !visible(row) || row.closest(outside)) continue;
			const items = itemsOf(row).filter(visible);
			const controls = items.map(controlOf);

			// Same row, same size: the drawn controls on one line share their top and height.
			const sized = controls.filter(
				(c): c is Element => !!c && drawn(c) && c.getAttribute("role") !== "switch",
			);
			for (const line of linesOf(sized)) {
				if (line.length < 2) continue;
				const rects = line.map((control) => control.getBoundingClientRect());
				const heights = rects.map((rect) => Math.round(rect.height));
				const tops = rects.map((rect) => Math.round(rect.top));
				if (Math.max(...heights) - Math.min(...heights) > 1) {
					problems["same size"]!.push(
						line.map((control, i) => describe(control) + " " + heights[i] + "px").join(", "),
					);
				} else if (Math.max(...tops) - Math.min(...tops) > 1) {
					problems["same size"]!.push(
						line.map((control, i) => describe(control) + " at " + tops[i] + "px").join(", "),
					);
				}
			}

			// No orphans: a wrapping row of controls doesn't leave one alone on its last line
			// while the line above holds two or more. A single control drawn with something beside
			// it, such as a locale switch with its icon, counts as a control.
			const groups = items.map(
				(item, i) =>
					controls[i] ??
					([...item.querySelectorAll(CONTROL)].filter(visible).length === 1 ? item : undefined),
			);
			if (style.flexWrap === "wrap" && items.length >= 3 && groups.every(Boolean)) {
				const lines = linesOf(groups as Element[]);
				const last = lines.at(-1)!;
				if (lines.length > 1 && last.length === 1 && lines.at(-2)!.length > 1) {
					problems.orphans!.push(describe(last[0]!) + " is alone on the last line of its row");
				}
			}
		}

		// One filter height: a list page's filter bar, the row that holds its search field, draws
		// every control 36px tall, and 40px on phones.
		const filterHeight = onPhone ? 40 : 36;
		for (const search of document.querySelectorAll('input[type="search"]')) {
			if (!visible(search) || search.closest(outside) || !search.closest("main")) continue;
			let bar = search.parentElement;
			while (bar && !(/flex|grid/.test(getComputedStyle(bar).display) && !controlOf(bar)))
				bar = bar.parentElement;
			if (!bar) continue;
			const fields = [
				...bar.querySelectorAll(
					'input:not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), [role="combobox"], button:not([role="switch"])',
				),
			]
				.filter(visible)
				.map((control) =>
					control.tagName === "INPUT" && controlOf(control.parentElement!)
						? control.parentElement!
						: control,
				)
				.filter((control) => visible(control) && drawn(control));
			for (const control of new Set(fields)) {
				const height = Math.round(control.getBoundingClientRect().height);
				if (Math.abs(height - filterHeight) > 1) {
					problems["same size"]!.push(
						describe(control) + " is " + height + "px in a filter bar of " + filterHeight + "px",
					);
				}
			}
		}

		// Cut-off placeholders: a field's placeholder, or a select's value, wider than its box.
		const context = document.createElement("canvas").getContext("2d")!;
		for (const field of document.querySelectorAll<HTMLInputElement>("input[placeholder]")) {
			if (field.value || !visible(field)) continue;
			const style = getComputedStyle(field);
			context.font = style.font;
			const room =
				field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			const width = context.measureText(field.placeholder).width;
			if (width > room + 1) {
				problems["cut-off placeholders"]!.push(
					describe(field) +
						' cuts off "' +
						field.placeholder +
						'" by ' +
						Math.round(width - room) +
						"px",
				);
			}
		}
		for (const select of document.querySelectorAll('[role="combobox"]')) {
			if (select.tagName === "INPUT" || !visible(select)) continue;
			for (const value of select.querySelectorAll<HTMLElement>("*")) {
				if (!(value.textContent ?? "").trim() || value.querySelector("*:not(svg *)")) continue;
				if (value.scrollWidth > value.clientWidth + 1) {
					problems["cut-off placeholders"]!.push(
						describe(select) + ' cuts off "' + (value.textContent ?? "").trim() + '"',
					);
				}
			}
		}

		// Alignment: in every visible grid, each row's items share a top, each column one start
		// edge, and the gaps between neighbours are equal.
		for (const grid of document.querySelectorAll<HTMLElement>("body *")) {
			const style = getComputedStyle(grid);
			if (style.display !== "grid" && style.display !== "inline-grid") continue;
			if (!visible(grid)) continue;
			if (style.gridTemplateColumns.split(" ").length < 2) continue;
			const items = [...grid.children]
				.filter((child) => getComputedStyle(child).position !== "absolute" && visible(child))
				.map((child) => ({ child, box: child.getBoundingClientRect() }))
				.filter(({ box }) => box.width > 0);
			if (items.length < 2) continue;
			const rows = new Map<number, typeof items>();
			for (const item of items) {
				const row =
					[...rows.keys()].find((top) => Math.abs(top - item.box.top) <= 1) ?? item.box.top;
				rows.set(row, [...(rows.get(row) ?? []), item]);
			}
			const starts = (row: typeof items) =>
				row
					.map(({ box }) =>
						Math.round(document.documentElement.dir === "rtl" ? box.right : box.left),
					)
					.toSorted((a, b) => a - b);
			const ordered = Array.from(rows, ([top, row]) => ({ top, row }))
				.toSorted((a, b) => a.top - b.top)
				.map(({ row }) => row);
			const firstStarts = starts(ordered[0]!);
			for (const row of ordered.slice(1)) {
				for (const start of starts(row)) {
					if (row.length > 1 && !firstStarts.some((edge) => Math.abs(edge - start) <= 1)) {
						problems.alignment!.push(
							describe(grid) + ": an item starts off the grid's columns at " + start + "px",
						);
						break;
					}
				}
			}
			for (const row of ordered) {
				const sorted = row.toSorted((a, b) => a.box.left - b.box.left);
				const gaps = sorted
					.slice(1)
					.map((item, index) => Math.round(item.box.left - sorted[index]!.box.right));
				if (gaps.length > 1 && Math.max(...gaps) - Math.min(...gaps) > 1) {
					problems.alignment!.push(describe(grid) + ": uneven gaps " + gaps.join(", ") + "px");
				}
			}
		}

		// Tap targets on phones: 40x40 at least, counting a label that wraps the control. Links
		// inside running text are exempt.
		if (onPhone) {
			for (const element of interactive) {
				if (element.closest("p, li > span") && element.tagName === "A") continue;
				const box = element.getBoundingClientRect();
				const label = element.closest("label")?.getBoundingClientRect();
				// A hit area drawn by an absolutely placed ::before or ::after counts too.
				let width = Math.max(box.width, label?.width ?? 0);
				let height = Math.max(box.height, label?.height ?? 0);
				for (const pseudo of ["::before", "::after"]) {
					const style = getComputedStyle(element, pseudo);
					if (style.content === "none" || style.position !== "absolute") continue;
					width = Math.max(width, parseFloat(style.width) || 0);
					height = Math.max(height, parseFloat(style.height) || 0);
				}
				if (width < 40 - 0.5 || height < 40 - 0.5) {
					problems["tap targets"]!.push(
						describe(element) + " is " + Math.round(width) + "x" + Math.round(height),
					);
				}
			}
		}
		// Bidi truncation: a block cut off with an ellipsis keeps the start of its text, which says
		// what it is. So its text doesn't mix Latin and Arabic runs unless one is isolated (a <bdi>, a
		// dir attribute or unicode-bidi: isolate), and its direction follows its text (dir="auto"):
		// an English value in a right-to-left row otherwise loses its first words, and an Arabic
		// title in a left-to-right sentence its first words. Code and form fields are left out.
		const latin = /[A-Za-z]/;
		const arabic =
			/[\u{0600}-\u{06FF}\u{0750}-\u{077F}\u{08A0}-\u{08FF}\u{FB50}-\u{FDFF}\u{FE70}-\u{FEFF}]/u;
		const firstStrong =
			/[A-Za-z\u{0600}-\u{06FF}\u{0750}-\u{077F}\u{08A0}-\u{08FF}\u{FB50}-\u{FDFF}\u{FE70}-\u{FEFF}]/u;
		const isolates = (element: Element) =>
			element.tagName === "BDI" ||
			element.hasAttribute("dir") ||
			/isolate|plaintext/.test(getComputedStyle(element).unicodeBidi);
		const runs = new Map<Element, string>();
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const text = node.textContent ?? "";
			if (!latin.test(text) && !arabic.test(text)) continue;
			let element = node.parentElement;
			if (!element || element.closest("script, style, code, pre, kbd, textarea, svg")) continue;
			if (!visible(element)) continue;
			let isolated = false;
			while (element && /^inline|^contents/.test(getComputedStyle(element).display)) {
				if (isolates(element)) isolated = true;
				element = element.parentElement;
			}
			if (!element || isolated) continue;
			runs.set(element, (runs.get(element) ?? "") + text);
		}
		for (const [block, text] of runs) {
			const style = getComputedStyle(block);
			const ellipsis =
				style.textOverflow === "ellipsis" ||
				(style.getPropertyValue("-webkit-line-clamp") || "none") !== "none";
			if (!ellipsis) continue;
			const cut =
				block.scrollWidth > block.clientWidth + 1 || block.scrollHeight > block.clientHeight + 1;
			if (!cut) continue;
			const first = text.match(firstStrong)?.[0] ?? "";
			const textDirection = latin.test(first) ? "ltr" : "rtl";
			if (latin.test(text) && arabic.test(text)) {
				problems.bidi!.push(
					describe(block).slice(0, 60) +
						" is cut off and mixes Latin and Arabic without isolating either",
				);
			} else if (textDirection !== style.direction) {
				problems.bidi!.push(
					describe(block).slice(0, 60) +
						" is " +
						textDirection +
						" text cut off in a " +
						style.direction +
						" box",
				);
			}
		}

		// Code reads left to right in every direction: a right-to-left code block reorders its
		// punctuation, so the example is wrong.
		for (const code of document.querySelectorAll("pre")) {
			if (!visible(code)) continue;
			const style = getComputedStyle(code);
			if (style.direction !== "ltr" || style.textAlign === "right") {
				problems.bidi!.push(describe(code).slice(0, 60) + " is code set right to left");
			}
		}

		for (const key of Object.keys(problems))
			problems[key] = [...new Set(problems[key])].slice(0, 25);
		return problems;
	}, phone);
}

test.describe.configure({ mode: "parallel" });

let params: Params | undefined;

test.describe("admin layout suite", () => {
	test.beforeAll(async () => {
		test.setTimeout(120_000);
		const serverInfo: ServerInfo = JSON.parse(
			readFileSync(resolve(tmpdir(), "emdash-pw-server.json"), "utf8"),
		);
		await seed(serverInfo);
		params = await resolveParams(serverInfo);
	});

	test("every admin route is covered", () => {
		const unknown = routerPaths().filter(
			(path) =>
				!(path in NOT_IN_SHELL) &&
				!(path in NEEDS_EXTERNAL_DATA) &&
				path.includes("$") &&
				"skip" in
					urlFor(path, {
						collection: "c",
						id: "i",
						taxonomy: "t",
						menu: "m",
						section: "s",
						contentType: "c",
						orgId: "o",
						pluginId: "p",
						pluginSettingsId: "p",
					}),
		);
		expect(unknown, "router paths this suite can't open: add them to urlFor").toEqual([]);
	});

	const paths = chunkOf(
		routerPaths().filter((path) => !(path in NOT_IN_SHELL) && (!ONLY || ONLY.includes(path))),
	);

	for (const path of paths) {
		for (const variant of VARIANTS) {
			const { screen, dir, theme } = variant;
			const phone = screen.width < 768;
			const name = path + " at " + screen.width + "x" + screen.height + " " + dir + " " + theme;
			test(name, async ({ browser, serverInfo }, testInfo) => {
				test.skip(path in NEEDS_EXTERNAL_DATA, NEEDS_EXTERNAL_DATA[path]!);
				const target = urlFor(path, params!);
				test.skip("skip" in target, "skip" in target ? target.skip : "");
				const known = KNOWN_FAILURES[path];
				const expectFail = !!known && (!known.only || known.only === deviceOf(screen.width));
				if (expectFail)
					testInfo.annotations.push({ type: "known layout failure", description: known.why });
				test.fail(expectFail);
				test.setTimeout(60_000);

				// Phones and tablets are touch screens, so coarse-pointer styles apply as on a device.
				const context = await browser.newContext({
					baseURL: serverInfo.baseUrl,
					viewport: screen,
					isMobile: phone,
					hasTouch: screen.width < 1024,
					colorScheme: theme,
				});
				const page = await context.newPage();
				try {
					await check(
						page,
						path,
						target as { url: string },
						variant,
						phone,
						serverInfo,
						testInfo,
						name,
					);
				} finally {
					await context.close();
				}
			});
		}
	}

	const screens = MULTISITE_SCREENS.filter(
		(screen) => !CHUNK || paths.includes(screen.route),
	).filter((screen) => !ONLY || ONLY.includes(screen.route));
	for (const screen of screens) {
		for (const variant of VARIANTS) {
			const phone = variant.screen.width < 768;
			const name =
				screen.name +
				" at " +
				variant.screen.width +
				"x" +
				variant.screen.height +
				" " +
				variant.dir +
				" " +
				variant.theme;
			test(name, async ({ browser, serverInfo }, testInfo) => {
				test.setTimeout(60_000);
				const context = await browser.newContext({
					baseURL: serverInfo.baseUrl,
					viewport: variant.screen,
					isMobile: phone,
					hasTouch: variant.screen.width < 1024,
					colorScheme: variant.theme,
				});
				const page = await context.newPage();
				try {
					await check(
						page,
						screen.route,
						{ url: screen.url, asSite: true, interact: screen.interact },
						variant,
						phone,
						serverInfo,
						testInfo,
						name,
					);
				} finally {
					await context.close();
				}
			});
		}
	}
});

async function check(
	page: Page,
	path: string,
	target: { url: string; asSite?: boolean; interact?: (page: Page) => Promise<void> },
	variant: Variant,
	phone: boolean,
	serverInfo: ServerInfo,
	testInfo: TestInfo,
	name: string,
) {
	await open(page, target.url, variant, serverInfo, target.asSite);
	if (target.interact) {
		await target.interact(page);
		await page.evaluate(() =>
			Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))),
		);
	}
	const problems = await measure(page, phone).catch(async () => {
		await page.waitForLoadState("load");
		return measure(page, phone);
	});
	if (SCREENSHOTS || Object.values(problems).some((list) => list.length > 0)) {
		await attachScreenshot(page, testInfo, name);
	}
	const debug = process.env.LAYOUT_SUITE_DEBUG;
	if (debug) {
		const line = name + " " + JSON.stringify(problems) + "\n";
		// A path collects every screen's problems in one file; the reporters only show the output of failing tests.
		if (debug === "1") console.log(line);
		else appendFileSync(debug, line);
	}
	const listOrDashboard = LIST_OR_DASHBOARD.test(path);
	if (!listOrDashboard) problems.window = [];
	expect(problems, "layout problems on " + name).toEqual({
		window: [],
		sideways: [],
		overlap: [],
		clipping: [],
		"partly hidden": [],
		"one primary": [],
		"icon labels": [],
		"native controls": [],
		"grey values": [],
		"same size": [],
		orphans: [],
		"cut-off placeholders": [],
		alignment: [],
		"tap targets": [],
		bidi: [],
	});
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
	const file = testInfo.outputPath(name.replace(/[^\w.-]+/g, "_") + ".png");
	await page.screenshot({ path: file });
	await testInfo.attach("screen", { path: file, contentType: "image/png" });
}
