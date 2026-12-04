/**
 * llms-full.txt endpoint
 *
 * GET /llms-full.txt - The llms.txt index followed by the text of each entry it lists.
 *
 * Starts with the custom llms.txt from the SEO settings when there is one.
 * Otherwise it lists the entries the sitemap lists, by collection. While the
 * site is in staging, the response is not cached.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import virtualConfig from "virtual:emdash/config";

import { handleLlmsData } from "#api/handlers/llms.js";
import { getPublicSiteUrl } from "#api/public-url.js";
import { getSiteSettingsWithDb } from "#settings/index.js";

import { resolveLocalizedContentRoutePath } from "../../i18n/resolve.js";
import { buildLlmsTxt } from "../../seo/llms.js";

export const prerender = false;

const TEXT = { "Content-Type": "text/plain; charset=utf-8" };

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash } = locals;
	if (!emdash?.db) {
		return new Response("EmDash is not configured\n", { status: 500, headers: TEXT });
	}

	try {
		const settings = await getSiteSettingsWithDb(emdash.db);
		const custom = settings.seo?.llmsTxt;
		const cacheControl = settings.staging ? "no-store" : "public, max-age=3600";

		const siteUrl = getPublicSiteUrl(url, emdash.config, settings.url, import.meta.env.BASE_URL);
		const result = await handleLlmsData(emdash.db, { full: true });
		if (!result.success) {
			return new Response("Failed to generate llms-full.txt\n", { status: 500, headers: TEXT });
		}

		const body = await buildLlmsTxt({
			title: settings.title,
			tagline: settings.tagline,
			custom,
			collections: result.data.collections,
			full: true,
			resolveUrl: async (collection, entry) => {
				const path = await resolveLocalizedContentRoutePath({
					pattern: collection.urlPattern,
					collection: collection.collection,
					slug: entry.slug || entry.id,
					id: entry.id,
					date: entry.publishedAt,
					locale: entry.locale,
					trailingSlash: virtualConfig?.trailingSlash,
				});
				return path === null ? null : `${siteUrl}${path}`;
			},
		});

		return new Response(body, { headers: { ...TEXT, "Cache-Control": cacheControl } });
	} catch (error) {
		console.error("[LLMS_TXT_ERROR]", error);
		return new Response("Failed to generate llms-full.txt\n", { status: 500, headers: TEXT });
	}
};
