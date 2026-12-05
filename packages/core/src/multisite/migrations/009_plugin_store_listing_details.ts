import type { Kysely } from "kysely";

interface ListingRow {
	slug: string;
	capabilities: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Gives store listings their own `routes` and `blocks` columns. Listings read
 * while those were packed into `capabilities` as `{ capabilities, routes,
 * blocks }` are split back out, leaving `capabilities` a plain array.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_plugin_store_listings").addColumn("routes", "text").execute();
	await db.schema.alterTable("_emdash_plugin_store_listings").addColumn("blocks", "text").execute();

	const listings = db.withTables<{
		_emdash_plugin_store_listings: ListingRow & {
			routes: string | null;
			blocks: string | null;
		};
	}>();
	const rows = await listings
		.selectFrom("_emdash_plugin_store_listings")
		.select(["slug", "capabilities"])
		.execute();
	for (const row of rows) {
		if (!row.capabilities) continue;
		let parsed: unknown;
		try {
			parsed = JSON.parse(row.capabilities);
		} catch {
			continue;
		}
		if (!isRecord(parsed)) continue;
		// oxlint-disable-next-line no-await-in-loop -- a handful of listings, one update each
		await listings
			.updateTable("_emdash_plugin_store_listings")
			.set({
				capabilities: JSON.stringify(Array.isArray(parsed.capabilities) ? parsed.capabilities : []),
				routes: JSON.stringify(Array.isArray(parsed.routes) ? parsed.routes : []),
				blocks: JSON.stringify(Array.isArray(parsed.blocks) ? parsed.blocks : []),
			})
			.where("slug", "=", row.slug)
			.execute();
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_plugin_store_listings").dropColumn("blocks").execute();
	await db.schema.alterTable("_emdash_plugin_store_listings").dropColumn("routes").execute();
}
