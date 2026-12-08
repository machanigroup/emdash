import { clsx } from "clsx";
import { useEffect, useState } from "react";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: Parameters<typeof clsx>) {
	return twMerge(clsx(inputs));
}

/**
 * Detects dark mode from `<html data-theme="dark">` or the system
 * `prefers-color-scheme` media query and stays in sync reactively.
 */
export function useIsDarkMode(): boolean {
	const [dark, setDark] = useState(() => {
		if (typeof document === "undefined") return false;
		const attr = document.documentElement.getAttribute("data-theme");
		if (attr === "dark") return true;
		if (attr === "light") return false;
		return window.matchMedia("(prefers-color-scheme: dark)").matches;
	});

	useEffect(() => {
		// Watch for data-theme attribute changes on <html>
		const observer = new MutationObserver(() => {
			const attr = document.documentElement.getAttribute("data-theme");
			if (attr === "dark") return setDark(true);
			if (attr === "light") return setDark(false);
			setDark(window.matchMedia("(prefers-color-scheme: dark)").matches);
		});
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme"],
		});

		// Also watch the system media query
		const mq = window.matchMedia("(prefers-color-scheme: dark)");
		const handler = (e: MediaQueryListEvent) => {
			if (!document.documentElement.hasAttribute("data-theme")) {
				setDark(e.matches);
			}
		};
		mq.addEventListener("change", handler);

		return () => {
			observer.disconnect();
			mq.removeEventListener("change", handler);
		};
	}, []);

	return dark;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/** The admin's language, from the document's `lang`; undefined outside a browser. */
export function documentLocale(): string | undefined {
	if (typeof document === "undefined") return undefined;
	return document.documentElement.lang || undefined;
}

/**
 * How long ago `iso` was, in `locale` (the admin's language by default), such as
 * "4 minutes ago" or "قبل ٤ دقائق".
 */
export function formatRelativeTime(iso: string, locale = documentLocale()): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	const diff = Math.floor((Date.now() - date.getTime()) / 1000);
	const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

	if (diff < MINUTE) return format.format(0, "second");
	if (diff < HOUR) return format.format(-Math.floor(diff / MINUTE), "minute");
	if (diff < DAY) return format.format(-Math.floor(diff / HOUR), "hour");
	if (diff < WEEK) return format.format(-Math.floor(diff / DAY), "day");
	if (diff < MONTH) return format.format(-Math.floor(diff / WEEK), "week");
	if (diff < YEAR) return format.format(-Math.floor(diff / MONTH), "month");
	return format.format(-Math.floor(diff / YEAR), "year");
}
