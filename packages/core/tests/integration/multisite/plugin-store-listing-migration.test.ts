import { afterEach, beforeEach, expect, it } from "vitest";

import * as m005 from "../../../src/multisite/migrations/005_plugin_store.js";
import * as m009 from "../../../src/multisite/migrations/009_plugin_store_listing_details.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

interface Listings {
	_emdash_plugin_store_listings: {
		slug: string;
		repo: string;
		capabilities: string | null;
		routes?: string | null;
		blocks?: string | null;
	};
}

describeEachDialect("control-plane migration 009", (dialect) => {
	let ctx: DialectTestContext;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		await m005.up(ctx.db);
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("moves routes and blocks packed into capabilities into their own columns", async () => {
		const db = ctx.db.withTables<Listings>();
		await db
			.insertInto("_emdash_plugin_store_listings")
			.values([
				{
					slug: "tresa-blocks",
					repo: "machanigroup/tresa-website",
					capabilities: JSON.stringify({
						capabilities: ["content:read"],
						routes: [{ name: "submit", public: true }],
						blocks: [{ type: "tresa.vehicle_spec", label: "Vehicle spec" }],
					}),
				},
				{
					slug: "audit-log",
					repo: "machanigroup/emdash-plugins",
					capabilities: JSON.stringify(["users:read"]),
				},
				{ slug: "broken", repo: "machanigroup/emdash-plugins", capabilities: null },
			])
			.execute();

		await m009.up(ctx.db);

		const rows = await db
			.selectFrom("_emdash_plugin_store_listings")
			.select(["slug", "capabilities", "routes", "blocks"])
			.orderBy("slug")
			.execute();
		expect(rows).toEqual([
			{ slug: "audit-log", capabilities: '["users:read"]', routes: null, blocks: null },
			{ slug: "broken", capabilities: null, routes: null, blocks: null },
			{
				slug: "tresa-blocks",
				capabilities: '["content:read"]',
				routes: '[{"name":"submit","public":true}]',
				blocks: '[{"type":"tresa.vehicle_spec","label":"Vehicle spec"}]',
			},
		]);
	});
});
