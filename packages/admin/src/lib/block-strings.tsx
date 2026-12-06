import { BlockStringsContext, type BlockStrings } from "@emdash-cms/blocks";
import { useLingui } from "@lingui/react/macro";
import type * as React from "react";
import { useMemo } from "react";

/** Gives Block Kit's own controls, such as Clear filters and the date range, the admin's language. */
export function BlockKitStrings({ children }: { children: React.ReactNode }) {
	const { t } = useLingui();
	const strings = useMemo<BlockStrings>(
		() => ({
			clearFilters: t`Clear filters`,
			anyDate: t`Any date`,
			fromDate: (date) => t`From ${date}`,
			untilDate: (date) => t`Until ${date}`,
			chooseDateRange: t`Choose a date range`,
			clear: t`Clear`,
			done: t`Done`,
		}),
		[t],
	);
	return <BlockStringsContext.Provider value={strings}>{children}</BlockStringsContext.Provider>;
}
