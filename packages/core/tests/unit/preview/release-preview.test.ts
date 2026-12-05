import { describe, expect, it } from "vitest";

import {
	RELEASE_PREVIEW_COOKIE,
	resolveReleasePreview,
} from "../../../src/preview/release-preview.js";
import {
	generatePreviewToken,
	generateReleasePreviewToken,
	verifyPreviewToken,
	verifyReleasePreviewToken,
} from "../../../src/preview/tokens.js";

const SECRET = "release-preview-secret";

function cookieJar(initial?: string) {
	const values = new Map<string, string>(initial ? [[RELEASE_PREVIEW_COOKIE, initial]] : []);
	return {
		values,
		get: (name: string) => (values.has(name) ? { value: values.get(name)! } : undefined),
		set: (name: string, value: string) => void values.set(name, value),
		delete: (name: string) => void values.delete(name),
	};
}

describe("release preview tokens", () => {
	it("round-trips a release ID", async () => {
		const token = await generateReleasePreviewToken({ releaseId: "rel_1", secret: SECRET });
		const result = await verifyReleasePreviewToken({ token, secret: SECRET });
		expect(result).toMatchObject({ valid: true, payload: { rel: "rel_1" } });
	});

	it("keeps entry and release tokens apart", async () => {
		const release = await generateReleasePreviewToken({ releaseId: "rel_1", secret: SECRET });
		const entry = await generatePreviewToken({ contentId: "posts:abc", secret: SECRET });
		expect(await verifyPreviewToken({ token: release, secret: SECRET })).toEqual({
			valid: false,
			error: "malformed",
		});
		expect(await verifyReleasePreviewToken({ token: entry, secret: SECRET })).toEqual({
			valid: false,
			error: "malformed",
		});
	});

	it("rejects a token signed with another secret, and an expired one", async () => {
		const token = await generateReleasePreviewToken({ releaseId: "rel_1", secret: "other" });
		expect(await verifyReleasePreviewToken({ token, secret: SECRET })).toMatchObject({
			valid: false,
			error: "invalid",
		});
		const expired = await generateReleasePreviewToken({
			releaseId: "rel_1",
			secret: SECRET,
			expiresIn: -10,
		});
		expect(await verifyReleasePreviewToken({ token: expired, secret: SECRET })).toMatchObject({
			valid: false,
			error: "expired",
		});
	});
});

describe("resolveReleasePreview cookie", () => {
	// Never reached: every case here ends before the release is loaded.
	const db = undefined as never;

	it("ends the preview on ?_preview=exit", async () => {
		const jar = cookieJar("token");
		const url = new URL("https://example.com/?_preview=exit");
		expect(await resolveReleasePreview(db, SECRET, url, jar)).toBeUndefined();
		expect(jar.values.has(RELEASE_PREVIEW_COOKIE)).toBe(false);
	});

	it("drops a cookie whose token no longer verifies", async () => {
		const expired = await generateReleasePreviewToken({
			releaseId: "rel_1",
			secret: SECRET,
			expiresIn: -10,
		});
		const jar = cookieJar(expired);
		const url = new URL("https://example.com/offers");
		expect(await resolveReleasePreview(db, SECRET, url, jar)).toBeUndefined();
		expect(jar.values.has(RELEASE_PREVIEW_COOKIE)).toBe(false);
	});
});
