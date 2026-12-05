import { useLingui } from "@lingui/react/macro";

import type { BrandRole } from "../../lib/api/group-media.js";

/** Names for the brand-kit roles a Group library asset can play. */
export function useBrandRoleLabels(): Record<BrandRole, string> {
	const { t } = useLingui();
	return {
		logo_light: t`Logo for light backgrounds`,
		logo_dark: t`Logo for dark backgrounds`,
		icon: t`Icon`,
		photography: t`Approved photography`,
	};
}

/** Tags typed as a comma-separated list. */
export function parseTags(value: string): string[] {
	return [
		...new Set(
			value
				.split(",")
				.map((tag) => tag.trim())
				.filter(Boolean),
		),
	];
}
