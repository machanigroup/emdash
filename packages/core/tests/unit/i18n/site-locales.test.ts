import { describe, expect, it } from "vitest";

import { resolveContentCreateLocale, type I18nConfig } from "../../../src/i18n/config.js";
import { setI18nConfig } from "../../../src/i18n/config.js";
import { getSiteI18nConfig, narrowI18nConfig } from "../../../src/i18n/site.js";
import { parseSiteLocales, requireSiteLocales } from "../../../src/multisite/locales.js";
import { runWithContext } from "../../../src/request-context.js";

const config: I18nConfig = {
	defaultLocale: "en",
	locales: ["en", "hi", "te"],
	fallback: { te: "hi", hi: "en" },
	localeAliases: { "hi-in": "hi" },
};

describe("per-site content locales", () => {
	it("keeps only the site's locales and the default", () => {
		expect(narrowI18nConfig(config, ["te"])).toEqual({
			defaultLocale: "en",
			locales: ["en", "te"],
			fallback: {},
			localeAliases: {},
		});
		expect(narrowI18nConfig(config, null)).toBe(config);
		expect(narrowI18nConfig(null, ["en"])).toBeNull();
	});

	it("narrows the request's config to the site it runs as", () => {
		setI18nConfig(config);
		try {
			const site = runWithContext({ editMode: false, siteId: "s", siteLocales: ["en"] }, () =>
				getSiteI18nConfig(),
			);
			expect(site?.locales).toEqual(["en"]);
			expect(() => resolveContentCreateLocale("hi", site)).toThrow(/not configured/);
			expect(resolveContentCreateLocale("hi", getSiteI18nConfig())).toBe("hi");
		} finally {
			setI18nConfig(null);
		}
	});

	it("validates a site's locales against the deployment", () => {
		expect(requireSiteLocales(["TE", "en"], config)).toEqual(["en", "te"]);
		expect(requireSiteLocales(["hi-IN", "en"], config)).toEqual(["en", "hi"]);
		expect(() => requireSiteLocales(["te"], config)).toThrow(/default language/);
		expect(() => requireSiteLocales(["en", "fr"], config)).toThrow(/fr/);
		expect(() => requireSiteLocales(["en"], { defaultLocale: "en", locales: ["en"] })).toThrow();
	});

	it("reads only lists of strings from the control plane", () => {
		expect(parseSiteLocales('["en","hi"]')).toEqual(["en", "hi"]);
		expect(parseSiteLocales(null)).toBeNull();
		expect(parseSiteLocales("[]")).toBeNull();
		expect(parseSiteLocales('{"en":1}')).toBeNull();
		expect(parseSiteLocales("not json")).toBeNull();
	});
});
