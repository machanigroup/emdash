import { describe, expect, it } from "vitest";

import {
	cloudflareImageUrl,
	cropFrameStyles,
	croppedSize,
	cropToPixelRect,
	focalPointInCrop,
	normalizeImageCrop,
	pixelRectToCrop,
} from "../../../src/media/crop.js";
import { normalizeMediaValue } from "../../../src/media/normalize.js";

describe("normalizeImageCrop", () => {
	it("keeps a crop that trims part of the image", () => {
		expect(normalizeImageCrop({ top: 0.1, left: 0.2, bottom: 0.3, right: 0 })).toEqual({
			top: 0.1,
			left: 0.2,
			bottom: 0.3,
			right: 0,
		});
	});

	it("drops a crop that trims nothing, so rendering is unchanged", () => {
		expect(normalizeImageCrop({ top: 0, left: 0, bottom: 0, right: 0 })).toBeNull();
	});

	it("drops crops that are malformed or keep no image", () => {
		expect(normalizeImageCrop(undefined)).toBeNull();
		expect(normalizeImageCrop({ top: 0.1, left: 0.1, bottom: 0.1 })).toBeNull();
		expect(normalizeImageCrop({ top: -0.1, left: 0, bottom: 0, right: 0 })).toBeNull();
		expect(normalizeImageCrop({ top: 0.6, left: 0, bottom: 0.4, right: 0 })).toBeNull();
		expect(normalizeImageCrop({ top: "0.1", left: 0, bottom: 0, right: 0 })).toBeNull();
	});
});

describe("crop geometry", () => {
	const crop = { top: 0.25, left: 0.1, bottom: 0.25, right: 0.4 };

	it("turns a crop into pixels and back", () => {
		const rect = cropToPixelRect(crop, 2000, 1000);
		expect(rect).toEqual({ x: 200, y: 250, width: 1000, height: 500 });
		expect(pixelRectToCrop(rect, 2000, 1000)).toEqual(crop);
		expect(croppedSize(crop, 2000, 1000)).toEqual({ width: 1000, height: 500 });
		expect(croppedSize(null, 2000, 1000)).toEqual({ width: 2000, height: 1000 });
	});

	it("moves a focal point into the cropped image and keeps it inside", () => {
		expect(focalPointInCrop(crop, 0.35, 0.5)).toEqual({ focalX: 0.5, focalY: 0.5 });
		expect(focalPointInCrop(crop, 0.9, 0.1)).toEqual({ focalX: 1, focalY: 0 });
		expect(focalPointInCrop(null, 0.3, 0.7)).toEqual({ focalX: 0.3, focalY: 0.7 });
	});

	it("frames only the cropped part of the image", () => {
		const styles = cropFrameStyles(crop, 2000, 1000);
		expect(styles.frame).toContain("aspect-ratio: 1000 / 500");
		expect(styles.frame).toContain("max-width: 1000px");
		expect(styles.image).toContain("width: 200%");
		expect(styles.image).toContain("height: 200%");
		expect(styles.image).toContain("left: -20%");
		expect(styles.image).toContain("top: -50%");
	});
});

describe("cloudflareImageUrl", () => {
	it("applies the crop, size, focal point and automatic format", () => {
		expect(
			cloudflareImageUrl("https://media.example.com/group/hero.jpg", {
				width: 800,
				height: 450,
				crop: { top: 0.25, left: 0.1, bottom: 0.25, right: 0.4 },
				sourceWidth: 2000,
				sourceHeight: 1000,
				focalX: 0.35,
				focalY: 0.5,
			}),
		).toBe(
			"https://media.example.com/cdn-cgi/image/trim.left=200,trim.top=250,trim.width=1000,trim.height=500,width=800,height=450,fit=crop,gravity=0.5x0.5,format=auto/group/hero.jpg",
		);
	});

	it("resizes an image on another zone by its full URL", () => {
		expect(
			cloudflareImageUrl("https://bucket.example.net/a.png", {
				width: 400,
				zone: "https://www.example.com",
			}),
		).toBe(
			"https://www.example.com/cdn-cgi/image/width=400,format=auto/https://bucket.example.net/a.png",
		);
	});

	it("leaves a relative URL alone without a zone", () => {
		expect(cloudflareImageUrl("/_emdash/api/media/file/a.png", { width: 400 })).toBe(
			"/_emdash/api/media/file/a.png",
		);
	});
});

describe("normalizeMediaValue keeps a per-use crop", () => {
	it("stores a valid crop and drops an invalid one", async () => {
		const crop = { top: 0.1, left: 0, bottom: 0.1, right: 0 };
		const kept = await normalizeMediaValue(
			{
				provider: "group",
				id: "01GROUP",
				src: "https://media.example.com/a.png",
				width: 10,
				height: 10,
				mimeType: "image/png",
				filename: "a.png",
				crop,
			},
			() => undefined,
		);
		expect(kept?.crop).toEqual(crop);
		const dropped = await normalizeMediaValue(
			{
				provider: "group",
				id: "01GROUP",
				src: "https://media.example.com/a.png",
				width: 10,
				height: 10,
				mimeType: "image/png",
				filename: "a.png",
				crop: { top: 2 },
			},
			() => undefined,
		);
		expect(dropped).not.toHaveProperty("crop");
	});
});
