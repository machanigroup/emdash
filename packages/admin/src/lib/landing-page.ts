import { useLingui } from "@lingui/react";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import {
	ApiResponseError,
	fetchContent,
	fetchTranslations,
	type ContentItem,
	type LandingPageReference,
} from "./api";
import { useCurrentUser } from "./api/current-user.js";
import { entryEditAccess } from "./content-permissions.js";
import { hasAdminPermission } from "./permissions.js";

/** What the admin offers for the site's landing page. */
export type LandingPageLink =
	| { kind: "entry"; collection: string; entry: ContentItem; locale?: string }
	| { kind: "choose" };

interface LandingPageManifest {
	landingPage?: LandingPageReference;
	collections: Record<string, unknown>;
	i18n?: { defaultLocale: string; locales: string[] };
}

/**
 * The content language the admin is working in: the URL's `?locale=`, then
 * the admin's own language, then the site's default. Undefined when the site
 * has one language.
 */
export function currentContentLocale(
	i18n: LandingPageManifest["i18n"],
	routeLocale: string | undefined,
	uiLocale: string | undefined,
): string | undefined {
	if (!i18n) return undefined;
	for (const candidate of [routeLocale, uiLocale]) {
		if (candidate && i18n.locales.includes(candidate)) return candidate;
	}
	return i18n.defaultLocale;
}

/**
 * The landing page's translation in `locale`, or the stored entry when it has
 * none there. Null when the stored entry no longer exists.
 */
export async function fetchLandingPageEntry(
	landingPage: LandingPageReference,
	locale: string | undefined,
): Promise<ContentItem | null> {
	let entry: ContentItem;
	try {
		entry = await fetchContent(landingPage.collection, landingPage.id);
	} catch (error) {
		if (error instanceof ApiResponseError && error.status === 404) return null;
		throw error;
	}
	if (!locale || entry.locale === locale) return entry;
	const { translations } = await fetchTranslations(landingPage.collection, entry.id);
	const translation = translations.find((candidate) => candidate.locale === locale);
	return translation ? fetchContent(landingPage.collection, translation.id) : entry;
}

/**
 * The landing page entry when the current user can edit it, or a prompt to
 * choose one for an Admin when the site has none. Null otherwise, and while
 * the entry loads.
 */
export function useLandingPage(
	manifest: LandingPageManifest,
	routeLocale?: string,
): LandingPageLink | null {
	const { i18n } = useLingui();
	const { data: user } = useCurrentUser();
	const reference =
		manifest.landingPage && Object.hasOwn(manifest.collections, manifest.landingPage.collection)
			? manifest.landingPage
			: undefined;
	const locale = currentContentLocale(manifest.i18n, routeLocale, i18n.locale);
	const { data: entry, isSuccess } = useQuery({
		queryKey: ["landing-page", reference?.collection, reference?.id, locale],
		queryFn: () => (reference ? fetchLandingPageEntry(reference, locale) : null),
		enabled: !!reference && !!user,
		staleTime: 60_000,
		retry: false,
	});

	const collection = reference?.collection;
	const multilingual = !!manifest.i18n;
	return React.useMemo((): LandingPageLink | null => {
		if (!user) return null;
		const isAdmin = hasAdminPermission(user, "settings:manage");
		if (!collection) return isAdmin ? { kind: "choose" } : null;
		if (!isSuccess) return null;
		if (!entry) return isAdmin ? { kind: "choose" } : null;
		if (!entryEditAccess(user, entry)) return null;
		return { kind: "entry", collection, entry, locale: multilingual ? entry.locale : undefined };
	}, [user, collection, isSuccess, entry, multilingual]);
}
