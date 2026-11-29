/**
 * A site's logo (`site:logo`), set from the shared admin's organization
 * pages of a multi-site deployment: chosen from the site's own media library
 * or uploaded into it. Deployment Admins only, like the rest of a site's
 * setup.
 */

import { hasPermission } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { ulid } from "ulidx";

import { MediaRepository } from "../../database/repositories/media.js";
import type { Database } from "../../database/types.js";
import { enrichImageMetadata } from "../../media/enrich.js";
import { resolveUploadMimeType } from "../../media/mime.js";
import { getRequestContext, runWithContext } from "../../request-context.js";
import { setSiteSettings } from "../../settings/index.js";
import type { Storage } from "../../storage/types.js";
import { computeContentHash } from "../../utils/hash.js";
import type { ApiResult } from "../types.js";
import { handleMediaCreate } from "./media.js";
import {
	siteLogo,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
	type SiteLogo,
} from "./multisite.js";
import type { SharedMediaUrl } from "./shared-media.js";

const UPLOAD_MIME_TYPES = new Set([
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/avif",
]);
const LOGO_MIME_TYPES = new Set([...UPLOAD_MIME_TYPES, "image/svg+xml"]);
const EXTENSION_PATTERN = /\.[a-z0-9]{1,8}$/i;

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(code: string, message: string, status?: number): Failure {
	return { success: false, error: { code, message }, ...(status ? { status } : {}) };
}

export interface SiteLogoUpload {
	filename: string;
	type: string;
	bytes: Uint8Array;
}

export interface SiteLogoDeps {
	/** The absolute public URL of the site's media files, for the response. */
	mediaUrls: (siteId: string) => Promise<SharedMediaUrl | null>;
}

/**
 * Writes `site:logo` in the site's database, as that site, so the settings
 * cache this worker keeps for the site is dropped.
 */
async function saveLogo(
	siteId: string,
	siteDb: Kysely<Database>,
	mediaId: string | null,
): Promise<void> {
	const parent = getRequestContext();
	const context = parent
		? { ...parent, siteId, db: siteDb }
		: { editMode: false, siteId, db: siteDb };
	await runWithContext(context, () =>
		setSiteSettings({ logo: mediaId === null ? null : { mediaId } }, siteDb),
	);
}

async function openSite(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
): Promise<Failure | Kysely<Database>> {
	if (!hasPermission(actor, "sites:manage")) return fail("FORBIDDEN", "Insufficient permissions");
	const siteDb = await ctx.siteDatabase(siteId);
	if (!siteDb) return fail("NOT_FOUND", "Site not found");
	return siteDb;
}

function isLogoMimeType(mimeType: string): boolean {
	return LOGO_MIME_TYPES.has(mimeType.toLowerCase());
}

/** Sets the site's logo to an image in its media library, or removes it with `mediaId: null`. */
export async function handleSetSiteLogo(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
	mediaId: string | null,
	deps: SiteLogoDeps,
): Promise<ApiResult<{ logo: SiteLogo | null }>> {
	try {
		const siteDb = await openSite(ctx, actor, siteId);
		if ("success" in siteDb) return siteDb;
		if (mediaId !== null) {
			const media = await new MediaRepository(siteDb).findById(mediaId);
			if (!media) return fail("NOT_FOUND", "This site's media library has no such file");
			if (!isLogoMimeType(media.mimeType)) {
				return fail(
					"VALIDATION_ERROR",
					"A logo must be a PNG, JPEG, WebP, GIF, AVIF, or SVG image",
				);
			}
		}
		await saveLogo(siteId, siteDb, mediaId);
		return {
			success: true,
			data: { logo: mediaId === null ? null : await siteLogo(ctx, siteId, deps.mediaUrls) },
		};
	} catch (error) {
		console.error("[emdash:multisite] setting a site's logo failed:", error);
		return fail("MULTISITE_ERROR", "Failed to set the logo", 500);
	}
}

/** Adds an image to the site's media library and makes it the site's logo. */
export async function handleUploadSiteLogo(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
	file: SiteLogoUpload,
	deps: SiteLogoDeps & {
		/** Opens the site's media storage, or null when the site has none. */
		storage: (siteId: string) => Promise<Storage | null>;
		maxUploadSize: number;
	},
): Promise<ApiResult<{ logo: SiteLogo | null }>> {
	let uploaded: { storage: Storage; key: string } | null = null;
	try {
		const siteDb = await openSite(ctx, actor, siteId);
		if ("success" in siteDb) return siteDb;
		const mimeType = resolveUploadMimeType(file.filename, file.type);
		if (!UPLOAD_MIME_TYPES.has(mimeType.toLowerCase())) {
			return fail("INVALID_TYPE", "Upload a PNG, JPEG, WebP, GIF, or AVIF image", 400);
		}
		if (file.bytes.byteLength > deps.maxUploadSize) {
			return fail("PAYLOAD_TOO_LARGE", "The image is too large", 413);
		}
		const storage = await deps.storage(siteId);
		if (!storage) return fail("NO_STORAGE", "This site has no media storage", 409);

		const contentHash = await computeContentHash(file.bytes);
		const repo = new MediaRepository(siteDb);
		let media = await repo.findByContentHash(contentHash);
		if (!media) {
			const filename = await repo.findAvailableFilename(file.filename);
			const id = ulid();
			const key = `${id}${EXTENSION_PATTERN.exec(filename)?.[0].toLowerCase() ?? ""}`;
			await storage.upload({ key, body: file.bytes, contentType: mimeType });
			uploaded = { storage, key };
			const enriched = await enrichImageMetadata(file.bytes, mimeType, { placeholders: true });
			const created = await handleMediaCreate(siteDb, {
				filename,
				mimeType,
				size: file.bytes.byteLength,
				width: enriched.width,
				height: enriched.height,
				storageKey: key,
				contentHash,
				blurhash: enriched.blurhash,
				dominantColor: enriched.dominantColor,
			});
			if (!created.success) throw new Error(created.error.message);
			media = created.data.item;
		}
		await saveLogo(siteId, siteDb, media.id);
		uploaded = null;
		return { success: true, data: { logo: await siteLogo(ctx, siteId, deps.mediaUrls) } };
	} catch (error) {
		console.error("[emdash:multisite] uploading a site's logo failed:", error);
		if (uploaded) {
			await uploaded.storage.delete(uploaded.key).catch(() => {});
		}
		return fail("MULTISITE_ERROR", "Failed to upload the logo", 500);
	}
}
