/**
 * The media library as a CSV list with each file's public URL, for handover,
 * audits, and offline backups alongside the site package.
 */

import type { Kysely } from "kysely";

import { MediaRepository } from "../../database/repositories/media.js";
import type { Database } from "../../database/types.js";
import { toCsv } from "../../utils/csv.js";
import type { ApiResult } from "../types.js";

const PAGE_SIZE = 100;

const HEADER = [
	"id",
	"filename",
	"url",
	"mime_type",
	"size_bytes",
	"width",
	"height",
	"alt",
	"caption",
	"folder_id",
	"created_at",
	"storage_key",
] as const;

/** Every ready media item as CSV. `urlFor` gives the absolute URL of a storage key. */
export async function handleMediaListCsv(
	db: Kysely<Database>,
	urlFor: (storageKey: string) => string,
): Promise<ApiResult<{ csv: string; count: number }>> {
	try {
		const repo = new MediaRepository(db);
		const rows: Array<Array<string | number | null>> = [];
		let cursor: string | undefined;
		do {
			// oxlint-disable-next-line no-await-in-loop -- each page needs the previous cursor
			const page = await repo.findMany({ limit: PAGE_SIZE, cursor });
			for (const item of page.items) {
				rows.push([
					item.id,
					item.filename,
					urlFor(item.storageKey),
					item.mimeType,
					item.size,
					item.width,
					item.height,
					item.alt,
					item.caption,
					item.folderId ?? null,
					item.createdAt,
					item.storageKey,
				]);
			}
			cursor = page.nextCursor;
		} while (cursor);
		return { success: true, data: { csv: toCsv(HEADER, rows), count: rows.length } };
	} catch (error) {
		console.error("[media-export] Failed to list media:", error);
		return {
			success: false,
			error: { code: "MEDIA_EXPORT_ERROR", message: "Failed to export the media list" },
		};
	}
}
