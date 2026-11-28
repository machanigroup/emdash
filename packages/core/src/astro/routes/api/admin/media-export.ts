/**
 * GET /_emdash/api/admin/media-export
 *
 * Downloads the site's media library as CSV, with each file's absolute
 * public URL. Read-only; needs the same permission as exporting the site.
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { handleMediaListCsv } from "#api/handlers/media-export.js";
import { getSiteBaseUrl } from "#api/site-url.js";
import { localMediaFileUrl } from "#media/url.js";

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);

	const denied = requirePerm(user, "transfer:export");
	if (denied) return denied;

	const origin = new URL(await getSiteBaseUrl(emdash.db, request, emdash.config)).origin;
	const publicUrl = emdash.getPublicMediaUrl ?? localMediaFileUrl;
	const result = await handleMediaListCsv(emdash.db, (key) => new URL(publicUrl(key), origin).href);
	if (!result.success) return unwrapResult(result);

	const stamp = new Date().toISOString().slice(0, 10);
	return new Response(result.data.csv, {
		status: 200,
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="media-${stamp}.csv"`,
			"Cache-Control": "private, no-store",
			"X-Content-Type-Options": "nosniff",
		},
	});
};
