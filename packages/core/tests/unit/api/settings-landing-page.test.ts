import type { APIContext } from "astro";
import { afterEach, beforeEach, expect, it } from "vitest";

import { handleSettingsUpdate } from "../../../src/api/handlers/settings.js";
import { GET as getManifest } from "../../../src/astro/routes/api/manifest.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { OptionsRepository } from "../../../src/database/repositories/options.js";
import { getSiteSettingsWithDb, setSiteSettings } from "../../../src/settings/index.js";
import {
	describeEachDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

describeEachDialect("landing page setting", (dialect) => {
	let ctx: DialectTestContext;
	let homeId: string;

	beforeEach(async () => {
		ctx = await setupForDialectWithCollections(dialect);
		const home = await new ContentRepository(ctx.db).create({
			type: "page",
			slug: "home",
			data: { title: "Home" },
		});
		homeId = home.id;
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function manifestLandingPage() {
		const response = await getManifest({
			locals: {
				emdash: {
					db: ctx.db,
					config: {},
					getManifest: async () => ({
						version: "test",
						hash: "test",
						collections: {},
						plugins: {},
						taxonomies: [],
					}),
				},
			},
		} as unknown as APIContext);
		const body = (await response.json()) as { data: { landingPage?: unknown } };
		return body.data.landingPage;
	}

	it("saves an existing entry and shows it in the admin manifest", async () => {
		const result = await handleSettingsUpdate(ctx.db, null, {
			landingPage: { collection: "page", id: homeId },
		});

		expect(result.success).toBe(true);
		expect(await manifestLandingPage()).toEqual({ collection: "page", id: homeId });
	});

	it("rejects an entry that does not exist", async () => {
		for (const landingPage of [
			{ collection: "page", id: "missing" },
			{ collection: "unknown_collection", id: homeId },
		]) {
			const result = await handleSettingsUpdate(ctx.db, null, { landingPage });

			expect(result.success).toBe(false);
			if (result.success) continue;
			expect(result.error.code).toBe("VALIDATION_ERROR");
		}
		expect(await new OptionsRepository(ctx.db).get("site:landingPage")).toBeNull();
	});

	it("still saves other settings when a stored landing page that was deleted is sent back", async () => {
		await setSiteSettings({ landingPage: { collection: "page", id: "deleted" } }, ctx.db);

		const result = await handleSettingsUpdate(ctx.db, null, {
			landingPage: { collection: "page", id: "deleted" },
			title: "Renamed",
		});

		expect(result.success).toBe(true);
		expect((await getSiteSettingsWithDb(ctx.db, null)).title).toBe("Renamed");
	});

	it("removes the landing page when it is set to null", async () => {
		await setSiteSettings({ landingPage: { collection: "page", id: homeId } }, ctx.db);

		const result = await handleSettingsUpdate(ctx.db, null, { landingPage: null });

		expect(result.success).toBe(true);
		expect(await manifestLandingPage()).toBeUndefined();
	});
});
