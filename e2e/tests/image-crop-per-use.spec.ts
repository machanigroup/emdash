/**
 * Per-use image crops: an image field crops its image for that use only,
 * the media library keeps one item, and the site renders the crop.
 */

import { test, expect, type ServerInfo } from "../fixtures";

/** A 40x20 PNG. */
const WIDE_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAOklEQVR4nO2WsQ0AAAjC+v/T9QkSlw6uxBCFIrgctnLOFWlBctBu0J7EYsaC2prEuthggXDLgNVvoj5sbjobLqOjWwAAAABJRU5ErkJggg==",
	"base64",
);

function headers(serverInfo: ServerInfo, json = false): Record<string, string> {
	return {
		Authorization: `Bearer ${serverInfo.token}`,
		Origin: serverInfo.baseUrl,
		"X-EmDash-Request": "1",
		...(json ? { "Content-Type": "application/json" } : {}),
	};
}

async function api<T>(serverInfo: ServerInfo, path: string, init: RequestInit = {}): Promise<T> {
	const response = await fetch(`${serverInfo.baseUrl}${path}`, init);
	if (!response.ok) throw new Error(`${init.method ?? "GET"} ${path} failed: ${response.status}`);
	return ((await response.json()) as { data: T }).data;
}

async function uploadWideImage(serverInfo: ServerInfo, filename: string) {
	const form = new FormData();
	form.append("file", new Blob([WIDE_PNG], { type: "image/png" }), filename);
	// Every run uploads the same bytes; a deduplicated upload would keep an earlier run's filename.
	form.append("deduplicate", "false");
	const data = await api<{ item: { id: string } }>(serverInfo, "/_emdash/api/media", {
		method: "POST",
		headers: headers(serverInfo),
		body: form,
	});
	return data.item;
}

test.describe("Per-use image crop", () => {
	test("crops a featured image for one use without copying it", async ({
		admin,
		page,
		serverInfo,
	}) => {
		test.setTimeout(90_000);
		const filename = `crop-per-use-${Date.now()}.png`;
		const media = await uploadWideImage(serverInfo, filename);
		const slug = `crop-per-use-${Date.now()}`;
		const created = await api<{ item: { id: string } }>(serverInfo, "/_emdash/api/content/posts", {
			method: "POST",
			headers: headers(serverInfo, true),
			body: JSON.stringify({
				slug,
				data: { title: "Crop per use", featured_image: { provider: "local", id: media.id } },
			}),
		});
		const postId = created.item.id;

		await admin.devBypassAuth();
		await admin.goToEditContent("posts", postId);
		await admin.waitForLoading();
		await admin.waitForEntryEditable();

		const field = page.locator("#field-featured_image");
		await field.getByRole("button", { name: "Crop for this use" }).click();
		const dialog = page.getByRole("dialog", { name: "Crop for this use" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByTestId("image-crop-previews")).toBeVisible();
		await dialog.getByRole("radio", { name: /Square/ }).click();
		await expect(dialog.getByTestId("media-image-cropper-frame")).toBeVisible();
		await dialog.getByRole("button", { name: "Apply" }).click();
		await expect(dialog).not.toBeVisible();
		await expect(field.getByTestId("image-cropped-note")).toBeVisible();

		await admin.clickSave();
		await admin.waitForSaveComplete();
		await api(serverInfo, `/_emdash/api/content/posts/${postId}/publish`, {
			method: "POST",
			headers: headers(serverInfo, true),
			body: "{}",
		});

		const saved = await api<{ item: { data: Record<string, unknown> } }>(
			serverInfo,
			`/_emdash/api/content/posts/${postId}`,
			{ headers: headers(serverInfo) },
		);
		const value = saved.item.data.featured_image as {
			id: string;
			crop?: { top: number; left: number; bottom: number; right: number };
		};
		expect(value.id).toBe(media.id);
		expect(value.crop).toBeDefined();
		const crop = value.crop!;
		const width = (1 - crop.left - crop.right) * 40;
		const height = (1 - crop.top - crop.bottom) * 20;
		expect(Math.abs(width - height)).toBeLessThanOrEqual(1);

		const library = await api<{ items: Array<{ filename: string }> }>(
			serverInfo,
			`/_emdash/api/media?q=${encodeURIComponent(filename.slice(0, -4))}&limit=100`,
			{ headers: headers(serverInfo) },
		);
		expect(library.items.filter((item) => item.filename.startsWith("crop-per-use-"))).toHaveLength(
			1,
		);

		await page.goto(`/image-crops?slug=${slug}`);
		const heroFrame = page.locator("#hero .emdash-image-crop");
		await expect(heroFrame).toHaveCount(1);
		const box = await heroFrame.boundingBox();
		expect(box).not.toBeNull();
		expect(Math.abs(box!.width - box!.height)).toBeLessThanOrEqual(1);
		await expect(page.locator("#card .emdash-image-crop")).toHaveCount(0);
		await expect(page.locator("#card img")).toHaveCount(1);
	});
});
