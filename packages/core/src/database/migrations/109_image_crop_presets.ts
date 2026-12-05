import { type Kysely, sql } from "kysely";

import { currentTimestamp } from "../dialect-helpers.js";

/**
 * Named shapes, such as a 16:9 hero or a 1:1 card, that editors crop an image
 * to for one use. Crops themselves are stored on each image value, so the
 * media item is never changed. Starts with three common shapes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await db.schema
		.createTable("_emdash_image_crop_presets")
		.ifNotExists()
		.addColumn("id", "text", (col) => col.primaryKey())
		.addColumn("label", "text", (col) => col.notNull())
		.addColumn("ratio_width", "integer", (col) => col.notNull())
		.addColumn("ratio_height", "integer", (col) => col.notNull())
		.addColumn("sort_order", "integer", (col) => col.notNull().defaultTo(0))
		.addColumn("created_at", "text", (col) => col.notNull().defaultTo(currentTimestamp(db)))
		.execute();

	const defaults = [
		{ id: "landscape", label: "Landscape", ratio_width: 16, ratio_height: 9, sort_order: 0 },
		{ id: "square", label: "Square", ratio_width: 1, ratio_height: 1, sort_order: 1 },
		{ id: "portrait", label: "Portrait", ratio_width: 4, ratio_height: 5, sort_order: 2 },
	];
	for (const preset of defaults) {
		// oxlint-disable-next-line no-await-in-loop -- three rows, each safe to retry
		await sql`
			insert into _emdash_image_crop_presets (id, label, ratio_width, ratio_height, sort_order)
			values (${preset.id}, ${preset.label}, ${preset.ratio_width}, ${preset.ratio_height}, ${preset.sort_order})
			on conflict (id) do nothing
		`.execute(db);
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.dropTable("_emdash_image_crop_presets").ifExists().execute();
}
