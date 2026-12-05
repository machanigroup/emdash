/**
 * Per-use image crop maths for the admin: converting between the crop frame's
 * percentages and stored crops, and working out what a layout shape shows.
 *
 * A stored crop is the fraction of the original trimmed from each edge.
 */

export interface ImageCrop {
	top: number;
	left: number;
	bottom: number;
	right: number;
}

/** A rectangle in percentages of the original image, as the crop frame reports it. */
export interface PercentRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** A rectangle in fractions of the original image. */
export interface FractionRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

const round = (value: number) => Math.round(value * 10_000) / 10_000;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFraction(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1;
}

/** The stored crop, or null when the value has none or it trims nothing. */
export function readImageCrop(value: unknown): ImageCrop | null {
	if (!isRecord(value)) return null;
	const { top, left, bottom, right } = value;
	if (!isFraction(top) || !isFraction(left) || !isFraction(bottom) || !isFraction(right)) {
		return null;
	}
	if (left + right >= 0.99 || top + bottom >= 0.99) return null;
	if (top === 0 && left === 0 && bottom === 0 && right === 0) return null;
	return { top, left, bottom, right };
}

export function percentRectToCrop(rect: PercentRect): ImageCrop | null {
	return readImageCrop({
		top: round(clamp01(rect.y / 100)),
		left: round(clamp01(rect.x / 100)),
		bottom: round(clamp01(1 - (rect.y + rect.height) / 100)),
		right: round(clamp01(1 - (rect.x + rect.width) / 100)),
	});
}

export function cropToPercentRect(crop: ImageCrop | null): PercentRect {
	if (!crop) return { x: 0, y: 0, width: 100, height: 100 };
	return {
		x: crop.left * 100,
		y: crop.top * 100,
		width: (1 - crop.left - crop.right) * 100,
		height: (1 - crop.top - crop.bottom) * 100,
	};
}

/**
 * The part of the original image a layout of `targetAspect` (width / height)
 * shows: the crop, cut down to that shape around the focal point, as a
 * cover-fitted image does.
 */
export function visibleWindow(
	crop: ImageCrop | null,
	focal: { focalX: number; focalY: number } | null,
	source: { width: number; height: number },
	targetAspect: number,
): FractionRect {
	const region = {
		x: crop?.left ?? 0,
		y: crop?.top ?? 0,
		width: crop ? 1 - crop.left - crop.right : 1,
		height: crop ? 1 - crop.top - crop.bottom : 1,
	};
	const regionAspect = (region.width * source.width) / (region.height * source.height);
	const point = focal ?? {
		focalX: region.x + region.width / 2,
		focalY: region.y + region.height / 2,
	};
	let width = region.width;
	let height = region.height;
	if (regionAspect > targetAspect) width = region.width * (targetAspect / regionAspect);
	else height = region.height * (regionAspect / targetAspect);
	const x = Math.min(region.x + region.width - width, Math.max(region.x, point.focalX - width / 2));
	const y = Math.min(
		region.y + region.height - height,
		Math.max(region.y, point.focalY - height / 2),
	);
	return { x, y, width, height };
}

function pct(value: number): string {
	return `${Math.round(value * 1_000_000) / 10_000}%`;
}

/** Styles for an image inside a box, so the box shows exactly `window` of it. */
export function windowImageStyle(window: FractionRect): Record<string, string> {
	return {
		position: "absolute",
		maxWidth: "none",
		maxHeight: "none",
		width: pct(1 / window.width),
		height: pct(1 / window.height),
		left: pct(-window.x / window.width),
		top: pct(-window.y / window.height),
	};
}
