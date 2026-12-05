/**
 * Release previews: a signed link that shows the site with one content
 * release's entries in place of their published versions, on every page.
 *
 * Opening the link stores its token in a cookie, so the preview follows the
 * visitor from page to page. `?_preview=exit` ends it.
 */

import type { Kysely } from "kysely";

import type { Database } from "../database/types.js";
import { isMissingTableError } from "../utils/db-errors.js";
import { verifyReleasePreviewToken } from "./tokens.js";

export const RELEASE_PREVIEW_COOKIE = "emdash-release-preview";
export const EXIT_PREVIEW_VALUE = "exit";

/** The entries a release preview shows as drafts, by collection. */
export interface ReleasePreview {
	id: string;
	entries: Record<string, string[]>;
}

/**
 * The entries of an open or scheduled release. A published or reverted
 * release has nothing pending, so its preview is the live site.
 */
export async function loadReleasePreview(
	db: Kysely<Database>,
	releaseId: string,
): Promise<ReleasePreview | null> {
	try {
		const rows = await db
			.selectFrom("_emdash_releases as r")
			.leftJoin("_emdash_release_items as i", "i.release_id", "r.id")
			.select(["r.status as status", "i.collection as collection", "i.entry_id as entry_id"])
			.where("r.id", "=", releaseId)
			.execute();
		if (rows.length === 0) return null;
		const entries: Record<string, string[]> = {};
		for (const row of rows) {
			if (!row.collection || !row.entry_id) continue;
			if (row.status !== "open" && row.status !== "scheduled" && row.status !== "publishing") {
				continue;
			}
			(entries[row.collection] ??= []).push(row.entry_id);
		}
		return { id: releaseId, entries };
	} catch (error) {
		if (isMissingTableError(error)) return null;
		throw error;
	}
}

interface CookieJar {
	get(name: string): { value: string } | undefined;
	set(
		name: string,
		value: string,
		options: { httpOnly: boolean; sameSite: "lax"; path: string; maxAge: number; secure: boolean },
	): void;
	delete(name: string, options: { path: string }): void;
}

/**
 * Reads a release preview from the `_preview` param or the preview cookie,
 * keeping the cookie in step: set for a new link, cleared when the token
 * expired or the visitor asked to exit.
 */
export async function resolveReleasePreview(
	db: Kysely<Database>,
	secret: string,
	url: URL,
	cookies: CookieJar,
): Promise<ReleasePreview | undefined> {
	const fromUrl = url.searchParams.get("_preview");
	if (fromUrl === EXIT_PREVIEW_VALUE) {
		cookies.delete(RELEASE_PREVIEW_COOKIE, { path: "/" });
		return undefined;
	}
	const token = fromUrl ?? cookies.get(RELEASE_PREVIEW_COOKIE)?.value;
	if (!token) return undefined;
	const result = await verifyReleasePreviewToken({ token, secret });
	if (!result.valid) {
		if (!fromUrl) cookies.delete(RELEASE_PREVIEW_COOKIE, { path: "/" });
		return undefined;
	}
	if (fromUrl) {
		cookies.set(RELEASE_PREVIEW_COOKIE, fromUrl, {
			httpOnly: true,
			sameSite: "lax",
			path: "/",
			maxAge: Math.max(result.payload.exp - Math.floor(Date.now() / 1000), 0),
			secure: url.protocol === "https:",
		});
	}
	return (await loadReleasePreview(db, result.payload.rel)) ?? undefined;
}
