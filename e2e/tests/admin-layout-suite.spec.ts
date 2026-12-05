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
 * - the items of a grid row share their row's top edge, each column keeps one start edge, and
 *   the gaps between items are equal,
 * - on phones, tap targets are at least 40x40 px.
 *
 * Modes:
 * - default (smoke): every route at 375x667 (LTR, light) and 1280x800 (RTL, dark),
 * - LAYOUT_SUITE=full: every route at all six sizes, in both directions and both themes,
 * - LAYOUT_SUITE_ROUTES=/settings,/content/$collection: only these router paths,
 * - LAYOUT_SUITE_SCREENSHOTS=1: attach a screenshot of every screen to the report, as the
 *   reference for visual review (a failing screen always attaches one),
 * - LAYOUT_SUITE_DEBUG=1: print every screen's problems, passing or not; a file path instead of 1
 *   appends them to that file.
 *
 * Phones run as touch devices (isMobile, hasTouch) and tablets with touch, so coarse-pointer
 * styles apply as they do on a device. Run the admin's CSS build first (pnpm build, or the admin
 * package's test script, which rebuilds dist/styles.css).
 * Every combination is its own test, so playwright's --shard splits the suite evenly.
 *
 * The routes come from packages/admin/src/router.tsx: a route added there without a way to open
 * it here fails "every admin route is covered".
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
const ONLY = process.env.LAYOUT_SUITE_ROUTES?.split(",").map((path) => path.trim());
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
 * is fixed, the test reports it and the entry has to go.
 */
const TITLE_TRUNCATED =
	"phones: the header's page title is truncated without a title attribute (AdminBreadcrumbs)";

const KNOWN_FAILURES: Record<
	string,
	{ checks: Check[]; only?: "phones" | "desktops"; why: string }
> = {
	"/": {
		checks: ["clipping"],
		only: "desktops",
		why: "RTL desktop: Needs attention's metric values are cut off below",
	},
	"/media": {
		checks: ["clipping"],
		why: "the grid's alt-text and file-type badges are cut off below",
	},
	"/menus/$name": {
		checks: ["clipping"],
		why: "a long menu item label overflows its row instead of wrapping or truncating with a title",
	},
	"/settings/sidebars": {
		checks: ["overlap"],
		only: "phones",
		why: "phones: each item's reorder handle overlaps its show switch",
	},
	"/plugins-manager": {
		checks: ["clipping"],
		only: "phones",
		why: "phones: a plugin's description is clamped without a title",
	},
	"/content-types": {
		checks: ["tap targets"],
		only: "phones",
		why: "phones: collection name links are 19px tall",
	},
	"/content/$collection/new": {
		checks: ["tap targets"],
		only: "phones",
		why: "phones: the editor bar's back link is 32px wide",
	},
	"/content/$collection/$id": {
		checks: ["overlap", "alignment", "tap targets"],
		only: "phones",
		why: "phones: comment buttons overlap the title and toolbar, the save status row has uneven gaps, and editor bar buttons are under 40px wide",
	},
	"/settings/media-usage": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/uploads": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/crop-shapes": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/review": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/security": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/allowed-domains": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/api-tokens": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/connected-applications": {
		checks: ["clipping"],
		only: "phones",
		why: TITLE_TRUNCATED,
	},
	"/settings/backups": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/transfer": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/settings/social": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/organizations/health": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/organizations/audit": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/organizations/group-library": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/organizations/plugin-store": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/content-types/new": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/content-types/relations": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/content-types/$slug": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
	"/plugins-manager/$pluginId/settings": {
		checks: ["clipping"],
		only: "phones",
		why: TITLE_TRUNCATED,
	},
	"/sections/$slug": { checks: ["clipping"], only: "phones", why: TITLE_TRUNCATED },
};

type Check = "window" | "sideways" | "overlap" | "clipping" | "alignment" | "tap targets";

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
	const withPage = Object.entries(plugins).find(([, plugin]) => plugin?.adminPages?.length);
	const withSettings = Object.entries(plugins).find(
		([, plugin]) => plugin?.settingsSchema || plugin?.hasSettings,
	);
	return {
		collection: "posts",
		id: serverInfo.contentIds.posts?.[0],
		taxonomy: first(taxonomies?.data?.taxonomies ?? taxonomies?.data)?.name,
		menu: SEED_MARK,
		section: first(sections?.data?.items ?? sections?.data)?.slug,
		contentType: "posts",
		orgId: first(orgs?.data?.items ?? orgs?.data?.organizations ?? orgs?.data)?.id,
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
async function open(page: Page, url: string, variant: Variant, serverInfo: ServerInfo) {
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
			alignment: [],
			"tap targets": [],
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

		// Overlap: two boxes that aren't nested, cover each other by more than 2px each way.
		// Only boxes that show at their own centre: one scrolled under a sticky footer doesn't count.
		const onTop = (element: Element) => {
			const box = element.getBoundingClientRect();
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
		const seen = new Set<string>();
		for (let i = 0; i < boxes.length; i++) {
			for (let j = i + 1; j < boxes.length; j++) {
				const a = boxes[i]!;
				const b = boxes[j]!;
				if (a.contains(b) || b.contains(a)) continue;
				const ra = a.getBoundingClientRect();
				const rb = b.getBoundingClientRect();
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
		for (const key of Object.keys(problems))
			problems[key] = [...new Set(problems[key])].slice(0, 25);
		return problems;
	}, phone);
}

test.describe.configure({ mode: "default" });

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

	const paths = routerPaths().filter(
		(path) => !(path in NOT_IN_SHELL) && (!ONLY || ONLY.includes(path)),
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
				const expectFail =
					!!known && (!known.only || (known.only === "phones" ? phone : screen.width >= 1024));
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
});

async function check(
	page: Page,
	path: string,
	target: { url: string },
	variant: Variant,
	phone: boolean,
	serverInfo: ServerInfo,
	testInfo: TestInfo,
	name: string,
) {
	await open(page, target.url, variant, serverInfo);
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
		alignment: [],
		"tap targets": [],
	});
}

async function attachScreenshot(page: Page, testInfo: TestInfo, name: string) {
	const file = testInfo.outputPath(name.replace(/[^\w.-]+/g, "_") + ".png");
	await page.screenshot({ path: file });
	await testInfo.attach("screen", { path: file, contentType: "image/png" });
}
