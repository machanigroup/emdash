import { afterEach, describe, expect, it } from "vitest";

import { formatRelativeTime } from "../src/utils.js";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

describe("formatRelativeTime", () => {
	afterEach(() => {
		document.documentElement.lang = "";
	});

	it("formats in the locale it is given", () => {
		expect(formatRelativeTime(minutesAgo(4), "en")).toBe("4 minutes ago");
		expect(formatRelativeTime(minutesAgo(4), "de")).toBe("vor 4 Minuten");
		expect(formatRelativeTime(minutesAgo(3 * 24 * 60), "fr")).toBe("il y a 3 jours");
	});

	it("uses the admin language from the document by default", () => {
		document.documentElement.lang = "ar";
		const expected = new Intl.RelativeTimeFormat("ar", { numeric: "auto" }).format(-4, "minute");
		expect(formatRelativeTime(minutesAgo(4))).toBe(expected);
		expect(formatRelativeTime(minutesAgo(4))).not.toContain("minutes");
	});

	it("says now for the last minute and the future", () => {
		expect(formatRelativeTime(new Date().toISOString(), "en")).toBe("now");
		expect(formatRelativeTime(new Date(Date.now() + 60_000).toISOString(), "en")).toBe("now");
	});

	it("covers weeks, months and years", () => {
		expect(formatRelativeTime(minutesAgo(10 * 24 * 60), "en")).toBe("last week");
		expect(formatRelativeTime(minutesAgo(65 * 24 * 60), "en")).toBe("2 months ago");
		expect(formatRelativeTime(minutesAgo(800 * 24 * 60), "en")).toBe("2 years ago");
	});

	it("returns an unreadable value unchanged", () => {
		expect(formatRelativeTime("not a date", "en")).toBe("not a date");
	});
});
