import type { I18nConfig } from "../i18n/config.js";
import { resolveConfiguredLocale } from "../i18n/config.js";
import { MultiSiteError } from "./errors.js";

/** Reads `_emdash_sites.locales`. Null, and anything that isn't a list of strings, means the deployment's locales. */
export function parseSiteLocales(value: string | null | undefined): string[] | null {
	if (!value) return null;
	try {
		const parsed: unknown = JSON.parse(value);
		if (!Array.isArray(parsed) || parsed.length === 0) return null;
		if (!parsed.every((locale) => typeof locale === "string")) return null;
		return parsed;
	} catch {
		return null;
	}
}

/**
 * A site's content locales as they are stored: each one matched to a locale
 * the deployment configures, in the deployment's order. The site must keep
 * the deployment's default locale, which public URLs and new content fall
 * back to.
 */
export function requireSiteLocales(
	locales: readonly string[],
	config: I18nConfig | null,
): string[] {
	if (!config || config.locales.length < 2) {
		throw new MultiSiteError(
			"INVALID_LOCALES",
			"This deployment has one content language, so a site can't choose its own",
		);
	}
	const chosen = new Set<string>();
	const unknown: string[] = [];
	for (const locale of locales) {
		const configured = resolveConfiguredLocale(locale.trim(), config);
		if (config.locales.includes(configured)) chosen.add(configured);
		else unknown.push(locale);
	}
	if (unknown.length > 0) {
		throw new MultiSiteError(
			"INVALID_LOCALES",
			`Not a content language of this deployment: ${unknown.join(", ")}`,
		);
	}
	if (!chosen.has(config.defaultLocale)) {
		throw new MultiSiteError(
			"INVALID_LOCALES",
			`A site must keep the default language, ${config.defaultLocale}`,
		);
	}
	return config.locales.filter((locale) => chosen.has(locale));
}
