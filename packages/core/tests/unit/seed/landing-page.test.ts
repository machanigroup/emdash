import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exportSeed } from "../../../src/cli/commands/export-seed.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { OptionsRepository } from "../../../src/database/repositories/options.js";
import type { Database } from "../../../src/database/types.js";
import { applySeed } from "../../../src/seed/apply.js";
import type { SeedFile } from "../../../src/seed/types.js";
import { validateSeed } from "../../../src/seed/validate.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

function seedWithHome(landingPage: { collection: string; id: string }): SeedFile {
	return {
		version: "1",
		settings: { title: "Beach House", landingPage },
		collections: [
			{
				slug: "site_content",
				label: "Site content",
				fields: [{ slug: "title", label: "Title", type: "string" }],
			},
		],
		content: {
			site_content: [
				{ id: "about", slug: "about", data: { title: "About" } },
				{ id: "home", slug: "home", data: { title: "Home" } },
			],
		},
	};
}

async function storedLandingPage(db: Kysely<Database>) {
	return new OptionsRepository(db).get<{ collection: string; id: string }>("site:landingPage");
}

describe("landing page in seeds", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	it("points the landing page at the seeded entry a $ref names", async () => {
		await applySeed(db, seedWithHome({ collection: "site_content", id: "$ref:home" }), {
			includeContent: true,
		});

		const landingPage = await storedLandingPage(db);
		expect(landingPage?.collection).toBe("site_content");
		const entry = await new ContentRepository(db).findById("site_content", landingPage!.id);
		expect(entry?.slug).toBe("home");
	});

	it("leaves the landing page unset when the seed applies without its content", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			await applySeed(db, seedWithHome({ collection: "site_content", id: "$ref:home" }));
		} finally {
			warn.mockRestore();
		}

		expect(await storedLandingPage(db)).toBeNull();
		expect(await new OptionsRepository(db).get("site:title")).toBe("Beach House");
	});

	it("does not replace a landing page the site already chose", async () => {
		await new OptionsRepository(db).set("site:landingPage", {
			collection: "site_content",
			id: "chosen",
		});

		await applySeed(db, seedWithHome({ collection: "site_content", id: "$ref:home" }), {
			includeContent: true,
		});

		expect(await storedLandingPage(db)).toEqual({ collection: "site_content", id: "chosen" });
	});

	it("exports the landing page as a $ref that a fresh site resolves to the same entry", async () => {
		await applySeed(db, seedWithHome({ collection: "site_content", id: "$ref:home" }), {
			includeContent: true,
		});

		const exported = await exportSeed(db, "all");
		expect(exported.settings?.landingPage?.id).toMatch(/^\$ref:/);

		const restored = await setupTestDatabase();
		try {
			await applySeed(restored, exported, { includeContent: true });
			const landingPage = await storedLandingPage(restored);
			const entry = await new ContentRepository(restored).findById("site_content", landingPage!.id);
			expect(entry?.slug).toBe("home");
		} finally {
			await teardownTestDatabase(restored);
		}
	});

	it("leaves the landing page out of an export without its content", async () => {
		await applySeed(db, seedWithHome({ collection: "site_content", id: "$ref:home" }), {
			includeContent: true,
		});
		const warnings: string[] = [];

		const exported = await exportSeed(db, undefined, { warn: (message) => warnings.push(message) });

		expect(exported.settings?.landingPage).toBeUndefined();
		expect(exported.settings?.title).toBe("Beach House");
		expect(warnings.some((message) => message.includes("landing page"))).toBe(true);
	});

	it("validates the landing page shape and its seed reference", () => {
		expect(
			validateSeed(seedWithHome({ collection: "site_content", id: "$ref:home" })).warnings,
		).toEqual([]);
		expect(
			validateSeed(seedWithHome({ collection: "site_content", id: "$ref:missing" })).warnings,
		).toContain('settings.landingPage: references unknown site_content content "missing"');
		const invalid = validateSeed(seedWithHome({ collection: "Site Content", id: "home" }));
		expect(invalid.valid).toBe(false);
		expect(invalid.errors[0]).toContain("settings.landingPage");
	});
});
