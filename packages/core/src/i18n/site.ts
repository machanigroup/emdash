import { getRequestContext } from "../request-context.js";
import { getI18nConfig, type I18nConfig } from "./config.js";

/**
 * The i18n config limited to `siteLocales`, the content locales one site of
 * a multi-site deployment uses. The default locale is always kept. Without
 * `siteLocales`, the config is returned unchanged.
 */
export function narrowI18nConfig(
	config: I18nConfig | null,
	siteLocales: readonly string[] | null | undefined,
): I18nConfig | null {
	if (!config || !siteLocales) return config;
	const allowed = new Set(siteLocales.map((locale) => locale.toLowerCase()));
	allowed.add(config.defaultLocale.toLowerCase());
	const keep = (locale: string) => allowed.has(locale.toLowerCase());
	const narrowed: I18nConfig = {
		...config,
		locales: config.locales.filter(keep),
	};
	if (config.fallback) {
		narrowed.fallback = Object.fromEntries(
			Object.entries(config.fallback).filter(([from, to]) => keep(from) && keep(to)),
		);
	}
	if (config.localeAliases) {
		narrowed.localeAliases = Object.fromEntries(
			Object.entries(config.localeAliases).filter(([, locale]) => keep(locale)),
		);
	}
	return narrowed;
}

/** The i18n config of the site this request runs as. */
export function getSiteI18nConfig(): I18nConfig | null {
	return narrowI18nConfig(getI18nConfig(), getRequestContext()?.siteLocales);
}
