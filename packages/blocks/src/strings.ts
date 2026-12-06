import { createContext } from "react";

/**
 * The words Block Kit's own controls show, in English. A host passes translated ones through
 * `BlockStringsContext` (the admin does, from its catalogs); plugin text is the plugin's own.
 */
export interface BlockStrings {
	/** The Clear filters button of a `clearable` form. */
	clearFilters: string;
	/** A date range control with no days picked, unless the element gives a placeholder. */
	anyDate: string;
	/** A date range with only its start. */
	fromDate: (date: string) => string;
	/** A date range with only its end. */
	untilDate: (date: string) => string;
	/** The calendar's title in the date range popover. */
	chooseDateRange: string;
	/** Empties the date range. */
	clear: string;
	/** Closes the date range popover. */
	done: string;
}

export const DEFAULT_BLOCK_STRINGS: BlockStrings = {
	clearFilters: "Clear filters",
	anyDate: "Any date",
	fromDate: (date) => `From ${date}`,
	untilDate: (date) => `Until ${date}`,
	chooseDateRange: "Choose a date range",
	clear: "Clear",
	done: "Done",
};

export const BlockStringsContext = createContext<BlockStrings>(DEFAULT_BLOCK_STRINGS);
