/**
 * The shapes editors crop an image to for one use, such as a 16:9 hero or a
 * 1:1 card. An image field can limit its crop dialog to some of them.
 */

import type { Kysely } from "kysely";
import { ulid } from "ulidx";

import { withTransaction } from "../../database/transaction.js";
import type { Database } from "../../database/types.js";
import type { ApiResult } from "../types.js";

export interface CropPreset {
	id: string;
	label: string;
	ratioWidth: number;
	ratioHeight: number;
}

export interface CropPresetInput {
	/** Omitted for a new preset. */
	id?: string;
	label: string;
	ratioWidth: number;
	ratioHeight: number;
}

async function listPresets(db: Kysely<Database>): Promise<CropPreset[]> {
	const rows = await db
		.selectFrom("_emdash_image_crop_presets")
		.select(["id", "label", "ratio_width", "ratio_height"])
		.orderBy("sort_order", "asc")
		.orderBy("id", "asc")
		.execute();
	return rows.map((row) => ({
		id: row.id,
		label: row.label,
		ratioWidth: Number(row.ratio_width),
		ratioHeight: Number(row.ratio_height),
	}));
}

export async function handleCropPresetList(
	db: Kysely<Database>,
): Promise<ApiResult<{ items: CropPreset[] }>> {
	try {
		return { success: true, data: { items: await listPresets(db) } };
	} catch (error) {
		console.error("[emdash] listing crop presets failed:", error);
		return {
			success: false,
			error: { code: "CROP_PRESET_LIST_ERROR", message: "Failed to list crop shapes" },
		};
	}
}

/**
 * Replaces the site's crop presets with `presets`, in that order. Presets
 * keep their ids, so fields that name them keep working; a removed preset
 * stops appearing in crop dialogs, and crops already saved with it stay.
 */
export async function handleCropPresetReplace(
	db: Kysely<Database>,
	presets: readonly CropPresetInput[],
): Promise<ApiResult<{ items: CropPreset[] }>> {
	const labels = new Set<string>();
	for (const preset of presets) {
		const key = preset.label.trim().toLowerCase();
		if (labels.has(key)) {
			return {
				success: false,
				error: { code: "VALIDATION_ERROR", message: `Two crop shapes are named "${preset.label}"` },
			};
		}
		labels.add(key);
	}
	try {
		await withTransaction(db, async (trx) => {
			const keep = presets.flatMap((preset) => (preset.id ? [preset.id] : []));
			let removal = trx.deleteFrom("_emdash_image_crop_presets");
			if (keep.length > 0) removal = removal.where("id", "not in", keep);
			await removal.execute();
			for (const [index, preset] of presets.entries()) {
				const values = {
					label: preset.label.trim(),
					ratio_width: preset.ratioWidth,
					ratio_height: preset.ratioHeight,
					sort_order: index,
				};
				// oxlint-disable-next-line no-await-in-loop -- a handful of rows, in order
				await trx
					.insertInto("_emdash_image_crop_presets")
					.values({ id: preset.id ?? ulid(), ...values })
					.onConflict((conflict) => conflict.column("id").doUpdateSet(values))
					.execute();
			}
		});
		return { success: true, data: { items: await listPresets(db) } };
	} catch (error) {
		console.error("[emdash] saving crop presets failed:", error);
		return {
			success: false,
			error: { code: "CROP_PRESET_SAVE_ERROR", message: "Failed to save crop shapes" },
		};
	}
}
