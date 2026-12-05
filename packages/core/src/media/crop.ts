/**
 * Per-use image crops.
 *
 * A crop is stored on an image value, not on the media item, so one library
 * image can be cropped differently wherever it is used. Each side is the
 * fraction of the original image trimmed from that edge, as Sanity stores it.
 */

export interface ImageCrop {
	top: number;
	left: number;
	bottom: number;
	right: number;
}

export interface PixelRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Smallest share of the original image a crop may keep on each axis. */
const MIN_KEPT = 0.01;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFraction(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1;
}

function round(value: number): number {
	return Math.round(value * 10_000) / 10_000;
}

/**
 * A crop when `value` describes one that keeps part of the image, otherwise
 * null. A crop that trims nothing is null too, so it never changes rendering.
 */
export function normalizeImageCrop(value: unknown): ImageCrop | null {
	if (!isRecord(value)) return null;
	const { top, left, bottom, right } = value;
	if (!isFraction(top) || !isFraction(left) || !isFraction(bottom) || !isFraction(right)) {
		return null;
	}
	if (1 - left - right < MIN_KEPT || 1 - top - bottom < MIN_KEPT) return null;
	if (top === 0 && left === 0 && bottom === 0 && right === 0) return null;
	return { top: round(top), left: round(left), bottom: round(bottom), right: round(right) };
}

/** The crop as a rectangle in the original image's pixels. */
export function cropToPixelRect(crop: ImageCrop, width: number, height: number): PixelRect {
	const x = Math.round(crop.left * width);
	const y = Math.round(crop.top * height);
	return {
		x,
		y,
		width: Math.max(1, Math.round((1 - crop.left - crop.right) * width)),
		height: Math.max(1, Math.round((1 - crop.top - crop.bottom) * height)),
	};
}

/** The crop that keeps a pixel rectangle of an image. */
export function pixelRectToCrop(rect: PixelRect, width: number, height: number): ImageCrop | null {
	if (width <= 0 || height <= 0) return null;
	return normalizeImageCrop({
		top: rect.y / height,
		left: rect.x / width,
		bottom: Math.max(0, (height - rect.y - rect.height) / height),
		right: Math.max(0, (width - rect.x - rect.width) / width),
	});
}

/** Width and height of the cropped image. */
export function croppedSize(
	crop: ImageCrop | null,
	width: number,
	height: number,
): { width: number; height: number } {
	if (!crop) return { width, height };
	const rect = cropToPixelRect(crop, width, height);
	return { width: rect.width, height: rect.height };
}

/**
 * A focal point given on the original image, moved into the cropped image's
 * coordinates and kept inside it.
 */
export function focalPointInCrop(
	crop: ImageCrop | null,
	focalX: number,
	focalY: number,
): { focalX: number; focalY: number } {
	if (!crop) return { focalX, focalY };
	const keptX = 1 - crop.left - crop.right;
	const keptY = 1 - crop.top - crop.bottom;
	const clamp = (value: number) => Math.min(1, Math.max(0, round(value)));
	return {
		focalX: clamp((focalX - crop.left) / keptX),
		focalY: clamp((focalY - crop.top) / keptY),
	};
}

function percent(value: number): string {
	return `${Math.round(value * 1_000_000) / 10_000}%`;
}

/**
 * Inline styles that show only the cropped part of an image: `frame` for a
 * box with the crop's shape that clips, and `image` for the full image
 * scaled and moved inside it. Works for any image source, so a crop needs no
 * server-side transform.
 */
export function cropFrameStyles(
	crop: ImageCrop,
	width: number,
	height: number,
): { frame: string; image: string } {
	const keptX = 1 - crop.left - crop.right;
	const keptY = 1 - crop.top - crop.bottom;
	const size = croppedSize(crop, width, height);
	return {
		frame: [
			"display: block",
			"position: relative",
			"overflow: hidden",
			`aspect-ratio: ${size.width} / ${size.height}`,
			"width: 100%",
			`max-width: ${size.width}px`,
		].join("; "),
		image: [
			"position: absolute",
			"max-width: none",
			"max-height: none",
			`width: ${percent(1 / keptX)}`,
			`height: ${percent(1 / keptY)}`,
			`left: ${percent(-crop.left / keptX)}`,
			`top: ${percent(-crop.top / keptY)}`,
		].join("; "),
	};
}

export interface CloudflareImageOptions {
	/** Output width in pixels. */
	width?: number;
	/** Output height in pixels. With both width and height the image is cropped to fill them. */
	height?: number;
	/** The image value's per-use crop. */
	crop?: ImageCrop | null;
	/** Focal point on the original image, as 0..1 fractions. */
	focalX?: number;
	focalY?: number;
	/** The original image's size, needed to turn a crop into pixels. */
	sourceWidth?: number;
	sourceHeight?: number;
	quality?: number;
	/** Output format. Defaults to `auto`, which serves AVIF or WebP when the browser accepts them. */
	format?: "auto" | "avif" | "webp" | "jpeg" | "png";
	/**
	 * The origin of the Cloudflare zone that resizes images. Defaults to the
	 * image's own origin.
	 */
	zone?: string;
}

/**
 * A Cloudflare image resizing URL (`/cdn-cgi/image/...`) that applies an
 * image value's crop and focal point. Returns `src` unchanged when it isn't
 * an absolute HTTP(S) URL and no zone is given.
 */
export function cloudflareImageUrl(src: string, options: CloudflareImageOptions = {}): string {
	let source: URL;
	try {
		source = new URL(src, options.zone);
	} catch {
		return src;
	}
	if (source.protocol !== "https:" && source.protocol !== "http:") return src;
	const zone = options.zone ? new URL(options.zone).origin : source.origin;

	const params: string[] = [];
	const crop = options.crop ?? null;
	if (crop && options.sourceWidth && options.sourceHeight) {
		const rect = cropToPixelRect(crop, options.sourceWidth, options.sourceHeight);
		params.push(
			`trim.left=${rect.x}`,
			`trim.top=${rect.y}`,
			`trim.width=${rect.width}`,
			`trim.height=${rect.height}`,
		);
	}
	if (options.width) params.push(`width=${Math.round(options.width)}`);
	if (options.height) params.push(`height=${Math.round(options.height)}`);
	if (options.width && options.height) params.push("fit=crop");
	if (options.focalX !== undefined && options.focalY !== undefined) {
		const point = focalPointInCrop(crop, options.focalX, options.focalY);
		params.push(`gravity=${point.focalX}x${point.focalY}`);
	}
	if (options.quality) params.push(`quality=${Math.round(options.quality)}`);
	params.push(`format=${options.format ?? "auto"}`);

	const path = source.origin === zone ? `${source.pathname}${source.search}` : source.href;
	return `${zone}/cdn-cgi/image/${params.join(",")}${path.startsWith("/") ? "" : "/"}${path}`;
}
