/**
 * An image selected in an entry while its co-editing room is still joining stays selected once the
 * room is live, and a click elsewhere while joining forgets it.
 */

import type { Page } from "@playwright/test";

import { test, expect } from "../fixtures";

const EDITOR = "#field-body .ProseMirror";
const IMAGE_URL = "http://media.example.test/joining.png";
const ROOM_JOIN = /\/_emdash\/api\/content\/posts\/[^/]+\/room\?/;
const JOIN_DELAY_MS = 4_000;

test.describe("Selecting an image while the room joins", () => {
	let id: string;
	let headers: Record<string, string>;

	test.beforeEach(async ({ admin, page, serverInfo }) => {
		headers = { Authorization: `Bearer ${serverInfo.token}`, "X-EmDash-Request": "1" };
		const slug = `image-joining-${crypto.randomUUID()}`;
		const created = await page.request.post("/_emdash/api/content/posts", {
			headers,
			data: {
				slug,
				data: {
					title: slug,
					body: [
						{
							_type: "block",
							_key: "intro",
							style: "normal",
							children: [{ _type: "span", _key: "s1", text: "Intro paragraph", marks: [] }],
							markDefs: [],
						},
						{
							_type: "image",
							_key: "image-1",
							asset: { _ref: "", url: IMAGE_URL },
							alt: "joining.png",
						},
					],
				},
			},
		});
		expect(created.ok(), await created.text()).toBe(true);
		const payload = (await created.json()) as { data: { item?: { id: string }; id?: string } };
		id = payload.data.item?.id ?? payload.data.id!;

		await page.route(IMAGE_URL, (route) =>
			route.fulfill({
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="gray"/></svg>',
				contentType: "image/svg+xml",
			}),
		);
		await page.route(ROOM_JOIN, async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			await new Promise((resolve) => setTimeout(resolve, JOIN_DELAY_MS));
			return route.continue();
		});
		await admin.devBypassAuth();
	});

	test.afterEach(async ({ page }) => {
		await page.request.delete(`/_emdash/api/content/posts/${id}?locale=en`, { headers });
		await page.request.delete(`/_emdash/api/content/posts/${id}/permanent`, { headers });
	});

	async function openWhileJoining(
		page: Page,
		admin: { goToEditContent: (c: string, i: string) => Promise<void> },
	) {
		await admin.goToEditContent("posts", id);
		const joining = page.getByRole("status").filter({ hasText: "Joining…" }).first();
		await expect(joining).toBeAttached();
		return joining;
	}

	test("the image is still selected once the room is live", async ({ admin, page }) => {
		const joining = await openWhileJoining(page, admin);
		await page.locator(EDITOR).getByRole("img", { name: "joining.png" }).click();
		await expect(joining).toBeAttached();

		await admin.waitForEntryEditable();
		const toolbar = page.getByRole("toolbar", { name: "Image controls" });
		await expect(toolbar).toBeVisible();
		await toolbar.getByRole("button", { name: "Alt text" }).click();
		await expect(toolbar.getByRole("textbox", { name: "Alt text" })).toBeVisible();
	});

	test("a click elsewhere while joining forgets the image", async ({ admin, page }) => {
		const joining = await openWhileJoining(page, admin);
		await page.locator(EDITOR).getByRole("img", { name: "joining.png" }).click();
		await page.locator(EDITOR).getByText("Intro paragraph").click();
		await expect(joining).toBeAttached();

		await admin.waitForEntryEditable();
		await expect(page.locator("form[data-co-editing-room]")).toHaveCount(1);
		await expect(page.getByRole("toolbar", { name: "Image controls" })).toHaveCount(0);
	});
});
