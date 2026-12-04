/**
 * Robots.txt endpoint
 *
 * GET /robots.txt - Serves robots.txt with sitemap reference
 *
 * If a custom robots.txt is configured in SEO settings, that is returned.
 * Otherwise generates a default that allows all crawlers and references
 * the sitemap. When `seo.disallowAiTraining` or `seo.disallowAiSearch` is
 * set, either version gets rules asking those AI crawlers to stay away. While the site is in
 * staging, the response is not cached.
 */

import type { APIRoute } from "astro";

import { getPublicSiteUrl } from "#api/public-url.js";
import { getSiteSettingsWithDb } from "#settings/index.js";

import { buildRobotsTxt } from "../../seo/robots.js";

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
	const { emdash } = locals;

	if (!emdash?.db) {
		// Return a permissive default if CMS isn't initialized
		return new Response("User-agent: *\nAllow: /\n", {
			status: 200,
			headers: { "Content-Type": "text/plain; charset=utf-8" },
		});
	}

	try {
		const settings = await getSiteSettingsWithDb(emdash.db);
		const siteUrl = getPublicSiteUrl(url, emdash.config, settings.url, import.meta.env.BASE_URL);
		const sitemapUrl = `${siteUrl}/sitemap.xml`;

		// Not cached while staging, so robots.txt edits before launch apply on the next request.
		const cacheControl = settings.staging ? "no-store" : "public, max-age=86400";

		return new Response(buildRobotsTxt({ seo: settings.seo, sitemapUrl }), {
			status: 200,
			headers: {
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": cacheControl,
			},
		});
	} catch {
		return new Response("User-agent: *\nAllow: /\n", {
			status: 200,
			headers: { "Content-Type": "text/plain; charset=utf-8" },
		});
	}
};
