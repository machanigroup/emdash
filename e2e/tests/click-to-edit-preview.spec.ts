/**
 * Click-to-edit in the editor's preview pane: clicking an annotated element in the preview
 * focuses its field, typing shows live in the preview, sections reorder from the preview, and
 * public renders carry no annotations or bridge.
 */
import { test, expect } from "../fixtures";

const COLLECTION = "click_to_edit_pages";

const csrfHeaders = (token: string) => ({
	Authorization: `Bearer ${token}`,
	"X-EmDash-Request": "1",
	"Content-Type": "application/json",
});

test.describe("click-to-edit preview", () => {
	test.skip(
		process.env.EMDASH_E2E_TARGET === "cloudflare",
		"The click-to-edit page is in the Node fixture.",
	);

	test("clicks in the preview focus fields, typing shows live, and sections reorder", async ({
		admin,
		page,
		serverInfo,
	}) => {
		test.setTimeout(120_000);
		await page.setViewportSize({ width: 1600, height: 900 });
		const headers = csrfHeaders(serverInfo.token);
		const suffix = crypto.randomUUID().slice(0, 8);
		const blockType = `click_section_${suffix}`;
		const slug = `click-${suffix}`;

		// Signed out until the public page is checked, so it renders as visitors get it.
		const create = async (url: string, body: unknown) => {
			const response = await page.request.post(url, { headers, data: body });
			expect(response.ok(), `${url}: ${await response.text()}`).toBe(true);
			return response.json();
		};

		await page.request.delete(`/_emdash/api/schema/collections/${COLLECTION}`, { headers });
		await create("/_emdash/api/schema/block-types", {
			slug: blockType,
			label: "Click Section",
			fields: [{ slug: "heading", label: "Heading", type: "string" }],
		});
		await create("/_emdash/api/schema/collections", {
			slug: COLLECTION,
			label: "Click Pages",
			labelSingular: "Click Page",
			urlPattern: "/click-to-edit/{slug}",
			supports: ["drafts", "revisions", "preview"],
		});
		await create(`/_emdash/api/schema/collections/${COLLECTION}/fields`, {
			slug: "title",
			label: "Title",
			type: "string",
			required: true,
		});
		await create(`/_emdash/api/schema/collections/${COLLECTION}/fields`, {
			slug: "layout",
			label: "Layout",
			type: "blocks",
			validation: { allowedTypes: [blockType] },
		});
		const created = await create(`/_emdash/api/content/${COLLECTION}`, {
			slug,
			data: {
				title: "Clickable page",
				layout: [
					{ _type: blockType, _key: "hero", _version: 1, heading: "Hero heading" },
					{ _type: blockType, _key: "story", _version: 1, heading: "Story heading" },
				],
			},
		});
		const id: string = created.data.item.id;

		try {
			await create(`/_emdash/api/content/${COLLECTION}/${id}/publish`, {});
			const publicPage = await page.request.get(`/click-to-edit/${slug}`);
			expect(publicPage.ok()).toBe(true);
			const publicHtml = await publicPage.text();
			expect(publicHtml).toContain("Hero heading");
			expect(publicHtml).not.toContain("data-emdash-ref");
			expect(publicHtml).not.toContain("data-emdash-preview-bridge");

			await admin.devBypassAuth();
			await page.goto(`/_emdash/admin/content/${COLLECTION}/${id}`);
			await admin.waitForShell();
			await admin.waitForLoading();
			const toggle = page.getByRole("button", { name: "Show the site beside the editor" });
			if (await toggle.isVisible()) await toggle.click();
			const frameElement = page.locator('iframe[title="Preview of this entry"]');
			await expect(frameElement).toHaveAttribute("data-click-to-edit", "", { timeout: 30_000 });
			const preview = page.frameLocator('iframe[title="Preview of this entry"]');

			await preview.locator("#heading-story").click();
			await expect(page.locator('[id="field-layout.story.heading"]')).toBeFocused();

			await preview.locator("#title").click();
			const title = page.locator('[id="field-title"]');
			await expect(title).toBeFocused();

			await title.fill("Clickable page, live");
			await expect(preview.locator("#title")).toHaveText("Clickable page, live");

			await preview.locator("#heading-hero").hover();
			const handle = preview.getByRole("button", { name: "Drag to reorder this section" });
			await handle.focus();
			await handle.press("ArrowDown");
			await expect
				.poll(() =>
					page
						.locator("[data-block-key]")
						.evaluateAll((blocks) => [
							...new Set(blocks.map((block) => block.getAttribute("data-block-key"))),
						]),
				)
				.toEqual(["story", "hero"]);
		} finally {
			await page.request.delete(`/_emdash/api/content/${COLLECTION}/${id}`, { headers });
			await page.request.delete(`/_emdash/api/schema/collections/${COLLECTION}`, { headers });
			await page.request.delete(`/_emdash/api/schema/block-types/${blockType}`, { headers });
		}
	});
});
