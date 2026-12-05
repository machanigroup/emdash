import "../dist/styles.css";
import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { KumoRouterLink } from "../src/App";
import { ThemeProvider } from "../src/components/ThemeProvider";
import type { AdminManifest } from "../src/lib/api";
import { LocaleDirectionProvider } from "../src/locales/index.js";
import { KumoTranslationsProvider } from "../src/locales/KumoTranslationsProvider";
import { loadMessages } from "../src/locales/loadMessages";
import { createAdminRouter } from "../src/router";
import { FITS, layoutOverflow } from "./utils/layout";
import { render } from "./utils/render.tsx";
import { createTestQueryClient } from "./utils/test-helpers";

const ADMIN = "/_emdash/admin";

const MANIFEST: AdminManifest = {
	version: "1.0.0",
	hash: "plugin-sections",
	authMode: "passkey",
	collections: {},
	plugins: {
		"webhook-notifier": {
			enabled: true,
			adminMode: "blocks",
			adminPages: [
				{ path: "/endpoints", label: "Endpoints", icon: "plugs-connected", group: "Webhooks" },
				{ path: "/deliveries", label: "Deliveries", icon: "list-checks", group: "Webhooks" },
				{ path: "/settings", label: "Settings", icon: "gear", group: "Webhooks" },
			],
		},
		"audit-log": {
			enabled: true,
			adminMode: "blocks",
			adminPages: [{ path: "/history", label: "Audit History", icon: "history" }],
		},
	},
	taxonomies: [],
};

interface Interaction {
	type: string;
	page?: string;
	action_id?: string;
	query?: Record<string, string>;
}

function json(data: unknown, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

let interactions: Interaction[];
let respond: (interaction: Interaction) => unknown;
let canMonitor: boolean | null;
let originalFetch: typeof fetch;
const originalUrl = window.location.href;

async function openAdmin(path: string, locale = "en") {
	const messages = locale === "en" ? {} : await loadMessages(locale);
	i18n.loadAndActivate({ locale, messages });
	window.history.replaceState(null, "", `${ADMIN}${path}`);
	const queryClient = createTestQueryClient();
	const router = createAdminRouter(queryClient);
	const screen = await render(
		<ThemeProvider defaultTheme="light">
			<I18nProvider i18n={i18n}>
				<LocaleDirectionProvider>
					<KumoTranslationsProvider>
						<Toasty>
							<QueryClientProvider client={queryClient}>
								<LinkProvider component={KumoRouterLink}>
									<RouterProvider router={router} />
								</LinkProvider>
							</QueryClientProvider>
						</Toasty>
					</KumoTranslationsProvider>
				</LocaleDirectionProvider>
			</I18nProvider>
		</ThemeProvider>,
	);
	return { screen, router };
}

function sectionNav() {
	return page.getByRole("navigation", { name: "Webhooks", exact: true });
}

beforeEach(() => {
	interactions = [];
	canMonitor = null;
	respond = (interaction) => ({
		blocks: [{ type: "header", text: `Page ${interaction.page ?? "?"}` }],
	});
	originalFetch = globalThis.fetch;
	globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		if (url === "/_emdash/api/manifest") return json({ data: MANIFEST });
		if (url === "/_emdash/api/auth/me") {
			return json({ data: { id: "user_1", email: "ada@example.com", name: "Ada", role: 50 } });
		}
		if (url === "/_emdash/api/multisite/orgs") {
			return canMonitor === null
				? json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404)
				: json({ data: { items: [], canCreate: false, canMonitor } });
		}
		if (url.startsWith("/_emdash/api/plugins/") && url.endsWith("/admin")) {
			const interaction = JSON.parse(init?.body as string) as Interaction;
			interactions.push(interaction);
			return json({ data: respond(interaction) });
		}
		return json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
	}) as typeof fetch;
});

afterEach(async () => {
	globalThis.fetch = originalFetch;
	window.history.replaceState(null, "", originalUrl);
	i18n.loadAndActivate({ locale: "en", messages: {} });
	document.documentElement.setAttribute("dir", "ltr");
	await page.viewport(1280, 800);
});

describe("plugin sections", () => {
	it("opens each page of a section with links to the others", async () => {
		await openAdmin("/plugins/webhook-notifier/deliveries");
		await expect.element(page.getByRole("heading", { name: "Page /deliveries" })).toBeVisible();

		const links = sectionNav().getByRole("link");
		await expect.element(links.first()).toBeVisible();
		expect(
			links.elements().map((link) => [link.textContent, link.getAttribute("aria-current")]),
		).toEqual([
			["Endpoints", null],
			["Deliveries", "page"],
			["Settings", null],
		]);

		await sectionNav().getByRole("link", { name: "Settings" }).click();
		await expect.element(page.getByRole("heading", { name: "Page /settings" })).toBeVisible();
		expect(window.location.pathname).toBe(`${ADMIN}/plugins/webhook-notifier/settings`);
		expect(interactions.at(-1)).toEqual({ type: "page_load", page: "/settings" });
	});

	it("shows no section links for a plugin page without a group", async () => {
		await openAdmin("/plugins/audit-log/history");
		await expect.element(page.getByRole("heading", { name: "Page /history" })).toBeVisible();
		expect(document.querySelector('nav[aria-label="Webhooks"]')).toBeNull();
	});

	it("keeps the page's state in the URL query", async () => {
		respond = (interaction) =>
			interaction.type === "block_action"
				? {
						blocks: [{ type: "header", text: "Failed deliveries" }],
						query: { status: "failed", endpoint: "e1" },
					}
				: {
						blocks: [
							{ type: "header", text: `Deliveries ${JSON.stringify(interaction.query ?? {})}` },
							{
								type: "actions",
								elements: [{ type: "button", action_id: "failed", label: "Failed only" }],
							},
						],
					};
		await openAdmin("/plugins/webhook-notifier/deliveries?endpoint=e1");
		await expect
			.element(page.getByRole("heading", { name: 'Deliveries {"endpoint":"e1"}' }))
			.toBeVisible();

		await page.getByRole("button", { name: "Failed only" }).click();
		await expect.element(page.getByRole("heading", { name: "Failed deliveries" })).toBeVisible();
		expect(interactions.at(-1)).toMatchObject({ type: "block_action", query: { endpoint: "e1" } });
		await vi.waitFor(() => expect(window.location.search).toBe("?status=failed&endpoint=e1"));
		// Setting the query doesn't load the page again.
		expect(interactions.filter((interaction) => interaction.type === "page_load")).toHaveLength(1);

		window.history.back();
		await expect.element(page.getByRole("heading", { name: /^Deliveries / })).toBeVisible();
	});

	it("shows links to Deployment Admin screens only to Deployment Admins", async () => {
		respond = () => ({
			blocks: [
				{
					type: "actions",
					elements: [
						{
							type: "link",
							label: "All companies",
							target: { kind: "admin", path: "/organizations/audit", query: { action: "publish" } },
						},
					],
				},
				{ type: "header", text: "History" },
			],
		});
		canMonitor = false;
		const first = await openAdmin("/plugins/audit-log/history");
		await expect.element(page.getByRole("heading", { name: "History" })).toBeVisible();
		await vi.waitFor(() =>
			expect(
				vi
					.mocked(globalThis.fetch)
					.mock.calls.some(([url]) => url === "/_emdash/api/multisite/orgs"),
			).toBe(true),
		);
		expect(page.getByRole("link", { name: "All companies" }).query()).toBeNull();
		await first.screen.unmount();

		canMonitor = true;
		await openAdmin("/plugins/audit-log/history");
		await expect
			.element(page.getByRole("link", { name: "All companies" }))
			.toHaveAttribute("href", `${ADMIN}/organizations/audit?action=publish`);
	});

	it.each(["ltr", "rtl"] as const)("fits the section links on a phone (%s)", async (dir) => {
		await page.viewport(360, 740);
		await openAdmin("/plugins/webhook-notifier/endpoints", dir === "rtl" ? "ar" : "en");
		const nav = sectionNav();
		await expect.element(nav).toBeVisible();
		expect(layoutOverflow(nav.element())).toEqual(FITS);
		const main = document.querySelector("main");
		expect(main && layoutOverflow(main)).toEqual(FITS);
	});
});
