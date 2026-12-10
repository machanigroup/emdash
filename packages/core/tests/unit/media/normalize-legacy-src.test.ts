import { describe, expect, it, vi } from "vitest";

import { normalizeMediaValue } from "../../../src/media/normalize.js";
import type { MediaProvider, MediaProviderItem } from "../../../src/media/types.js";

const LIBRARY_ITEM: MediaProviderItem = {
	id: "01ABC",
	filename: "portrait.jpg",
	mimeType: "image/jpeg",
	width: 800,
	height: 1000,
	alt: "Library alt",
	meta: { storageKey: "01ABC.jpg" },
};

function localProvider(): MediaProvider {
	return {
		list: vi.fn().mockResolvedValue({ items: [] }),
		get: vi.fn(async (id: string) =>
			id === LIBRARY_ITEM.id || id === LIBRARY_ITEM.meta?.storageKey ? LIBRARY_ITEM : null,
		),
		getEmbed: vi.fn().mockReturnValue({ type: "image", src: "/test" }),
	};
}

function withLocal(): (id: string) => MediaProvider | undefined {
	const local = localProvider();
	return (id) => (id === "local" ? local : undefined);
}

const noProviders = (): MediaProvider | undefined => undefined;

const OTHER_ORIGIN = "https://machanigroup.com/leadership/x.jpg";
const INTERNAL = "/_emdash/api/media/file/01ABC.jpg";
const INTERNAL_MISSING = "/_emdash/api/media/file/01GONE.jpg";

describe("normalizeMediaValue keeps the only address a value has", () => {
	it("keeps a seeded { src, alt } on another origin as external media", async () => {
		const result = await normalizeMediaValue({ src: OTHER_ORIGIN, alt: "Leader" }, withLocal());
		expect(result).toEqual({ provider: "external", id: "", src: OTHER_ORIGIN, alt: "Leader" });
	});

	it("keeps the admin's upgraded legacy shape { id: '', src }", async () => {
		const result = await normalizeMediaValue({ id: "", src: OTHER_ORIGIN }, noProviders);
		expect(result).toEqual({ provider: "external", id: "", src: OTHER_ORIGIN });
	});

	it("keeps an explicit local value that has only an absolute src", async () => {
		const result = await normalizeMediaValue(
			{ provider: "local", id: "", src: OTHER_ORIGIN, alt: "Leader" },
			withLocal(),
		);
		expect(result).toEqual({ provider: "external", id: "", src: OTHER_ORIGIN, alt: "Leader" });
	});

	it("keeps a relative src that is not an internal file URL", async () => {
		const result = await normalizeMediaValue({ src: "/leadership/x.jpg" }, withLocal());
		expect(result).toEqual({ provider: "external", id: "", src: "/leadership/x.jpg" });
	});

	it.each([
		["with no provider", { src: INTERNAL, alt: "Mine" }],
		["marked local with an empty id", { provider: "local", id: "", src: INTERNAL, alt: "Mine" }],
	])("resolves an internal file URL %s through the local provider", async (_label, value) => {
		const result = await normalizeMediaValue(value, withLocal());
		expect(result).toMatchObject({
			provider: "local",
			id: "01ABC",
			alt: "Mine",
			filename: "portrait.jpg",
			width: 800,
			height: 1000,
			meta: { storageKey: "01ABC.jpg" },
		});
		expect(result?.src).toBeUndefined();
	});

	it("keeps an internal file URL that the library does not know as its address", async () => {
		const result = await normalizeMediaValue({ src: INTERNAL_MISSING, alt: "Gone" }, withLocal());
		expect(result).toEqual({ provider: "external", id: "", src: INTERNAL_MISSING, alt: "Gone" });
	});

	it("keeps an internal file URL when no local provider is available", async () => {
		const result = await normalizeMediaValue({ src: INTERNAL }, noProviders);
		expect(result).toEqual({ provider: "external", id: "", src: INTERNAL });
	});

	it("keeps per-use focal point, crop and caption on a legacy value", async () => {
		const value = {
			src: OTHER_ORIGIN,
			alt: "Leader",
			caption: "Founder",
			focalX: 0.25,
			focalY: 0.75,
			crop: { top: 0.1, left: 0.1, bottom: 0.1, right: 0.1 },
		};
		const result = await normalizeMediaValue(value, withLocal());
		expect(result).toMatchObject({ ...value, provider: "external", id: "" });
	});

	it("still strips src from library-picked local media", async () => {
		const result = await normalizeMediaValue(
			{ provider: "local", id: "01ABC", src: INTERNAL },
			withLocal(),
		);
		expect(result).toMatchObject({ provider: "local", id: "01ABC", filename: "portrait.jpg" });
		expect(result?.src).toBeUndefined();
	});

	const shapes: [string, Record<string, unknown>][] = [
		["seeded other-origin src", { src: OTHER_ORIGIN, alt: "Leader" }],
		["upgraded legacy string", { id: "", src: OTHER_ORIGIN }],
		["local with only an absolute src", { provider: "local", id: "", src: OTHER_ORIGIN }],
		["relative src", { src: "/leadership/x.jpg" }],
		["internal file URL", { src: INTERNAL, alt: "Mine" }],
		["local with only an internal file URL", { provider: "local", id: "", src: INTERNAL }],
		["unknown internal file URL", { src: INTERNAL_MISSING }],
		["library-picked local", { provider: "local", id: "01ABC", alt: "Mine" }],
		["external", { provider: "external", id: "", src: OTHER_ORIGIN }],
	];

	it.each(shapes)("never saves %s without an address", async (_label, value) => {
		const result = await normalizeMediaValue(value, withLocal());
		expect(result).not.toBeNull();
		const hasAddress = Boolean(result?.src) || Boolean(result?.id);
		expect(hasAddress).toBe(true);
	});

	it.each(shapes)("is stable when %s is normalized twice", async (_label, value) => {
		const once = await normalizeMediaValue(value, withLocal());
		const twice = await normalizeMediaValue(once, withLocal());
		expect(twice).toEqual(once);
	});
});
