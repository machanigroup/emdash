import { describe, expect, it } from "vitest";

import {
	cropToPercentRect,
	percentRectToCrop,
	readImageCrop,
	visibleWindow,
	windowImageStyle,
} from "../../src/lib/image-crop";

describe("per-use image crops", () => {
	it("turns the crop frame into a stored crop and back", () => {
		const crop = percentRectToCrop({ x: 10, y: 25, width: 50, height: 50 });
		expect(crop).toEqual({ top: 0.25, left: 0.1, bottom: 0.25, right: 0.4 });
		expect(cropToPercentRect(crop)).toEqual({ x: 10, y: 25, width: 50, height: 50 });
	});

	it("stores nothing for a frame over the whole image", () => {
		expect(percentRectToCrop({ x: 0, y: 0, width: 100, height: 100 })).toBeNull();
		expect(cropToPercentRect(null)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
	});

	it("ignores stored crops it can't use", () => {
		expect(readImageCrop({ top: 0.5, left: 0, bottom: 0.5, right: 0 })).toBeNull();
		expect(readImageCrop({ top: "0.1" })).toBeNull();
		expect(readImageCrop(null)).toBeNull();
	});

	it("shows a square layout as the part of the crop around the focus point", () => {
		const shown = visibleWindow(
			{ top: 0, left: 0, bottom: 0, right: 0.5 },
			{ focalX: 0.4, focalY: 0.5 },
			{ width: 2000, height: 1000 },
			1,
		);
		expect(shown).toEqual({ x: 0, y: 0, width: 0.5, height: 1 });
		const wide = visibleWindow(
			null,
			{ focalX: 0.9, focalY: 0.5 },
			{ width: 1000, height: 1000 },
			2,
		);
		expect(wide.width).toBe(1);
		expect(wide.height).toBeCloseTo(0.5);
		expect(wide.y).toBeCloseTo(0.25);
	});

	it("positions the image so the box shows only that part", () => {
		expect(windowImageStyle({ x: 0.25, y: 0, width: 0.5, height: 1 })).toMatchObject({
			width: "200%",
			height: "100%",
			left: "-50%",
			top: "0%",
		});
	});
});
