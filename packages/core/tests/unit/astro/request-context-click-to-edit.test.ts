/**
 * Click-to-edit on preview renders: with `clickToEdit` on, a valid preview token turns on the
 * entries' `edit` annotations and injects the preview bridge. Anything else renders as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("astro:middleware", () => ({
	defineMiddleware: (handler: unknown) => handler,
}));
vi.mock("virtual:emdash/config", () => ({
	default: { clickToEdit: true, multiSite: { adminUrl: "https://cms.example.org/_emdash/admin" } },
}));
vi.mock("astro:content", async () => {
	const { emdashLoader } = await import("../../../src/loader.js");
	const loader = emdashLoader();
	return {
		getLiveEntry: async (_name: string, filter: never) => {
			const entry = await loader.loadEntry!({ filter });
			return entry && !("error" in entry) ? { entry, cacheHint: {} } : { entry: undefined };
		},
	};
});

import type { Kysely } from "kysely";

import onRequest from "../../../src/astro/middleware/request-context.js";
import { resolveSecretsCached } from "../../../src/config/secrets.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { Database } from "../../../src/database/types.js";
import { generatePreviewToken } from "../../../src/preview/tokens.js";
import { getEmDashEntry } from "../../../src/query.js";
import { runWithContext } from "../../../src/request-context.js";
import { editSection } from "../../../src/visual-editing/editable.js";
import { createPostFixture } from "../../utils/fixtures.js";
import { setupTestDatabaseWithCollections, teardownTestDatabase } from "../../utils/test-db.js";

describe("click-to-edit preview renders", () => {
	let db: Kysely<Database>;
	let postId: string;

	beforeEach(async () => {
		db = await setupTestDatabaseWithCollections();
		const content = new ContentRepository(db);
		const created = await content.create(
			createPostFixture({ slug: "first", data: { title: "First" } }),
		);
		await content.publish("post", created.id);
		postId = created.id;
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	async function render(search: string) {
		const url = new URL(`https://site.example.org/posts/first${search}`);
		const context = {
			request: new Request(url),
			url,
			cookies: { get: vi.fn(() => undefined), set: vi.fn() },
			locals: { user: null, emdash: { db } },
			cache: { set: vi.fn() },
			isPrerendered: false,
		} as unknown as Parameters<typeof onRequest>[0];
		const response = await runWithContext({ editMode: false, db }, () =>
			onRequest(context, async () => {
				const { entry } = await getEmDashEntry("post", "first");
				const title = entry?.edit.title?.["data-emdash-ref"];
				const section = entry ? editSection(entry.edit, "layout", "hero")["data-emdash-ref"] : "";
				return new Response(
					`<!doctype html><html><body><h1 data-ref='${title ?? ""}'>t</h1><div data-section='${section ?? ""}'></div></body></html>`,
					{ headers: { "content-type": "text/html" } },
				);
			}),
		);
		return response.text();
	}

	async function token(secret?: string) {
		const previewSecret = secret ?? (await resolveSecretsCached(db)).previewSecret;
		return generatePreviewToken({ contentId: `post:${postId}`, secret: previewSecret });
	}

	it("annotates entries and injects the bridge for a valid token", async () => {
		const html = await render(`?_preview=${encodeURIComponent(await token())}`);

		expect(html).toContain(
			`data-ref='${JSON.stringify({ collection: "post", id: postId, status: "published", field: "title" })}'`,
		);
		expect(html).toContain(
			`data-section='${JSON.stringify({ collection: "post", id: postId, status: "published", field: "layout.hero", kind: "section" })}'`,
		);
		expect(html).toContain("data-emdash-preview-bridge");
		expect(html).toContain('"https://cms.example.org"');
		expect(html.indexOf("data-emdash-preview-bridge")).toBeLessThan(html.lastIndexOf("</body>"));
	});

	it.each([
		{ name: "a public render", search: async () => "" },
		{
			name: "a token signed with another secret",
			search: async () => `?_preview=${encodeURIComponent(await token("other-secret"))}`,
		},
	])("leaves $name without annotations or bridge", async ({ search }) => {
		const html = await render(await search());

		expect(html).toContain("data-ref=''");
		expect(html).toContain("data-section=''");
		expect(html).not.toContain("data-emdash-preview-bridge");
	});
});
