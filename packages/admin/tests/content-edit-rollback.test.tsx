import { Toasty } from "@cloudflare/kumo";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import "../dist/styles.css";
import { ThemeProvider } from "../src/components/ThemeProvider.js";
import type { AdminManifest } from "../src/lib/api/index.js";
import type { BlockType } from "../src/lib/api/schema.js";
import { createAdminRouter } from "../src/router.js";
import { render } from "./utils/render.js";
import { createMockFetch, createTestQueryClient } from "./utils/test-helpers.js";

const HERO_FIELDS = Array.from({ length: 10 }, (_, index) => `line_${index + 1}`);

const HERO: BlockType = {
	id: "hero-id",
	slug: "hero",
	label: "Hero",
	category: "Layout",
	currentVersion: 1,
	source: "user",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
	versions: [
		{
			id: "hero-v1",
			blockTypeId: "hero-id",
			version: 1,
			fields: HERO_FIELDS.map((slug) => ({ slug, label: slug, type: "string" })),
			fingerprint: "hero-v1",
			active: true,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
	],
};

const MANIFEST: AdminManifest = {
	version: "1.0.0",
	hash: "abc123",
	authMode: "passkey",
	collections: {
		pages: {
			label: "Pages",
			labelSingular: "Page",
			supports: ["drafts"],
			hasSeo: false,
			fields: {
				title: { kind: "string", label: "Title" },
				items: {
					kind: "repeater",
					label: "Items",
					validation: { subFields: [{ slug: "label", label: "Label", type: "string" }] },
				},
				content: {
					kind: "blocks",
					label: "Content",
					blockTypes: [HERO],
					validation: { allowedTypes: ["hero"] },
				},
			},
		},
	},
	plugins: {},
	taxonomies: [],
	i18n: undefined,
};

const PAGE = {
	id: "page_1",
	type: "pages",
	slug: "contact",
	status: "published",
	locale: "en",
	translationGroup: null,
	data: {
		title: "Contact",
		items: [{ label: "First item" }],
		content: Array.from({ length: 30 }, (_, index) => ({
			_type: "hero",
			_key: `block_${index + 1}`,
			_version: 1,
			line_1: "Talk to the team",
		})),
	},
	authorId: null,
	primaryBylineId: null,
	createdAt: "2026-01-01T00:00:00Z",
	updatedAt: "2026-01-01T00:00:00Z",
	publishedAt: "2026-01-01T00:00:00Z",
	scheduledAt: null,
	liveRevisionId: null,
	draftRevisionId: null,
};

function buildApp() {
	const queryClient = createTestQueryClient();
	const router = createAdminRouter(queryClient);
	function TestApp() {
		return (
			<I18nProvider i18n={i18n}>
				<ThemeProvider defaultTheme="light">
					<Toasty>
						<QueryClientProvider client={queryClient}>
							<RouterProvider router={router} />
						</QueryClientProvider>
					</Toasty>
				</ThemeProvider>
			</I18nProvider>
		);
	}
	return { router, TestApp };
}

describe("ContentEditPage opened from an audit log Roll back link", () => {
	let mockFetch: ReturnType<typeof createMockFetch>;

	beforeEach(() => {
		mockFetch = createMockFetch();
		mockFetch
			.on("GET", "/_emdash/api/manifest", { data: MANIFEST })
			.on("GET", "/_emdash/api/auth/me", { data: { id: "user_01", role: 50 } })
			.on("GET", "/_emdash/api/content/pages/page_1", { data: { item: PAGE } })
			.on("GET", "/_emdash/api/admin/users", { data: { items: [] } })
			.on("GET", "/_emdash/api/admin/bylines", { data: { items: [] } })
			.on("GET", "/_emdash/api/revisions/rev_1/rollback", {
				data: {
					revision: {
						id: "rev_1",
						createdAt: "2026-01-01 09:00:00",
						publishedAt: "2026-01-01 09:00:00",
						author: { id: "user_01", name: "Asha" },
						data: { title: "Get in touch" },
					},
					entry: {
						collection: "pages",
						id: "page_1",
						locale: "en",
						status: "published",
						liveRevisionId: "rev_2",
						draftRevisionId: null,
					},
					live: { revisionId: "rev_2", data: { title: "Contact" } },
					collection: {
						label: "Pages",
						labelSingular: "Page",
						fields: MANIFEST.collections.pages.fields,
					},
				},
			})
			.on("POST", "/_emdash/api/revisions/rev_1/rollback", {
				data: { item: { ...PAGE, data: { ...PAGE.data, title: "Get in touch" } } },
			});
	});

	afterEach(() => {
		mockFetch.restore();
	});

	it("confirms, rolls back and publishes, then clears the link's search parameters", async () => {
		const mockedFetch = globalThis.fetch;
		const posts: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
			if (init?.method === "POST" && url.endsWith("/rollback"))
				posts.push(typeof init.body === "string" ? init.body : "");
			return mockedFetch(input, init);
		}) as typeof fetch;

		const { router, TestApp } = buildApp();
		await router.navigate({
			to: "/content/$collection/$id",
			params: { collection: "pages", id: "page_1" },
			search: { revision: "rev_1", rollback: "1" },
		});
		const screen = await render(<TestApp />);

		const dialog = screen.getByRole("dialog", { name: "Roll back to this version?" });
		await expect.element(dialog).toHaveTextContent("Changed the title");
		await dialog.getByRole("button", { name: "Roll back and publish" }).click();

		await expect.poll(() => posts).toEqual([JSON.stringify({ publish: true })]);
		await expect.poll(() => router.state.location.search).toEqual({});
		await expect.element(screen.getByText("Rolled back", { exact: true })).toBeVisible();
	});
});
