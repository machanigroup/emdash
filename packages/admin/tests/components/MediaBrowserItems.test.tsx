import { expect, it } from "vitest";

import { MediaBrowserItem } from "../../src/components/media/MediaBrowserItems.js";
import type { MediaItem } from "../../src/lib/api/media.js";
import { render } from "../utils/render.tsx";

function image(overrides: Partial<MediaItem> = {}): MediaItem {
	return {
		id: "media_01",
		filename: "photo.jpg",
		mimeType: "image/jpeg",
		url: "/_emdash/api/media/file/media_01.jpg",
		size: 1024,
		width: 800,
		height: 600,
		createdAt: "2026-01-01T00:00:00Z",
		...overrides,
	};
}

it.each(["grid", "list"] as const)(
	"flags an image without alt text in the %s layout",
	async (layout) => {
		const screen = await render(<MediaBrowserItem item={image()} layout={layout} />);

		const button = screen.getByRole("button", { name: "photo.jpg" });
		await expect.element(screen.getByText("No alt text")).toBeVisible();
		await expect.element(button).toHaveAccessibleDescription("No alt text");
	},
);

it.each([
	["described", image({ alt: "A lake at dawn" })],
	["decorative", image({ alt: "", decorative: true })],
	["not an image", image({ filename: "report.pdf", mimeType: "application/pdf" })],
])("does not flag an item that is %s", async (_label, item) => {
	const screen = await render(<MediaBrowserItem item={item} layout="grid" />);

	await expect.element(screen.getByRole("button", { name: item.filename })).toBeInTheDocument();
	expect(screen.getByText("No alt text").query()).toBeNull();
});
