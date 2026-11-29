import { describe, expect, it } from "vitest";

import {
	DEFAULT_UPLOAD_POLICY,
	isUploadTypeAllowed,
	maxUploadSizeFor,
	prepareUploadBytes,
	type UploadPolicy,
} from "../../../src/media/upload-policy.js";
import { PNG_4x4 } from "../../utils/image-fixtures.js";

const MB = 1024 * 1024;

describe("isUploadTypeAllowed", () => {
	it("uses the built-in list when the site has none", () => {
		expect(isUploadTypeAllowed(DEFAULT_UPLOAD_POLICY, "image/png", null)).toBe(true);
		expect(isUploadTypeAllowed(DEFAULT_UPLOAD_POLICY, "image/svg+xml", null)).toBe(false);
		expect(isUploadTypeAllowed(DEFAULT_UPLOAD_POLICY, "application/zip", ["application/zip"])).toBe(
			true,
		);
	});

	it("replaces the built-in list with the site's", () => {
		const policy: UploadPolicy = { allowedTypes: ["image/", "application/zip"], sizeLimits: [] };
		expect(isUploadTypeAllowed(policy, "image/svg+xml", null)).toBe(true);
		expect(isUploadTypeAllowed(policy, "application/zip", null)).toBe(true);
		expect(isUploadTypeAllowed(policy, "video/mp4", null)).toBe(false);
	});

	it("bounds a field's own list by the site's", () => {
		const policy: UploadPolicy = { allowedTypes: ["image/png"], sizeLimits: [] };
		expect(isUploadTypeAllowed(policy, "application/zip", ["application/zip"])).toBe(false);
		expect(isUploadTypeAllowed(policy, "image/png", ["image/png", "application/zip"])).toBe(true);
	});
});

describe("maxUploadSizeFor", () => {
	const policy: UploadPolicy = {
		allowedTypes: null,
		sizeLimits: [
			{ type: "image/", maxBytes: 5 * MB },
			{ type: "image/gif", maxBytes: 2 * MB },
			{ type: "video/", maxBytes: 500 * MB },
		],
	};

	it("prefers an exact type over a prefix", () => {
		expect(maxUploadSizeFor(policy, "image/gif", 50 * MB)).toBe(2 * MB);
		expect(maxUploadSizeFor(policy, "image/png", 50 * MB)).toBe(5 * MB);
	});

	it("never exceeds the deployment limit", () => {
		expect(maxUploadSizeFor(policy, "video/mp4", 50 * MB)).toBe(50 * MB);
	});

	it("falls back to the deployment limit for types without a rule", () => {
		expect(maxUploadSizeFor(policy, "application/pdf", 50 * MB)).toBe(50 * MB);
	});
});

describe("prepareUploadBytes", () => {
	it("returns sanitized SVG bytes", () => {
		const prepared = prepareUploadBytes(
			"image/svg+xml",
			new TextEncoder().encode(
				'<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>',
			),
		);
		expect(prepared.ok && new TextDecoder().decode(prepared.bytes)).toBe(
			'<svg xmlns="http://www.w3.org/2000/svg"></svg>',
		);
	});

	it("rejects an SVG that is not SVG", () => {
		expect(prepareUploadBytes("image/svg+xml", new TextEncoder().encode("<html></html>")).ok).toBe(
			false,
		);
	});

	it("rejects contents that don't match the type", () => {
		expect(prepareUploadBytes("image/jpeg", PNG_4x4)).toMatchObject({
			ok: false,
			code: "INVALID_TYPE",
		});
		expect(prepareUploadBytes("image/png", PNG_4x4)).toEqual({ ok: true, bytes: PNG_4x4 });
	});
});
