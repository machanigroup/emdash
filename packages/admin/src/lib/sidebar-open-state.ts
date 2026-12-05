import * as React from "react";

/** Where the user's own choice (expanded or collapsed) is remembered. */
export const SIDEBAR_OPEN_STORAGE_KEY = "emdash-sidebar-open";

/** Below this the sidebar is a drawer (Kumo's mobile breakpoint). */
const MOBILE_QUERY = "(max-width: 767px)";
/** Tablets: the sidebar starts as an icon rail so the page gets the width. */
const TABLET_QUERY = "(min-width: 768px) and (max-width: 1023px)";

function readStored(): boolean | null {
	try {
		const value = window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY);
		if (value === "1") return true;
		if (value === "0") return false;
	} catch {
		// localStorage unavailable: fall back to the screen size
	}
	return null;
}

function useMediaQuery(query: string): boolean {
	const subscribe = React.useCallback(
		(callback: () => void) => {
			const mql = window.matchMedia(query);
			mql.addEventListener("change", callback);
			return () => mql.removeEventListener("change", callback);
		},
		[query],
	);
	return React.useSyncExternalStore(
		subscribe,
		() => window.matchMedia(query).matches,
		() => false,
	);
}

/**
 * The desktop sidebar's open state. Tablets (768 to 1023 px wide) start with
 * the icon rail, wider screens start expanded, and once the user toggles it
 * that choice wins and is remembered. On phones the sidebar is Kumo's drawer,
 * which keeps its own state, so `open` is undefined there.
 */
export function useSidebarOpenState(): {
	open: boolean | undefined;
	onOpenChange: ((open: boolean) => void) | undefined;
} {
	const isMobile = useMediaQuery(MOBILE_QUERY);
	const isTablet = useMediaQuery(TABLET_QUERY);
	const [stored, setStored] = React.useState<boolean | null>(() =>
		typeof window === "undefined" ? null : readStored(),
	);

	const onOpenChange = React.useCallback((next: boolean) => {
		setStored(next);
		try {
			window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, next ? "1" : "0");
		} catch {
			// localStorage unavailable: the choice lasts for this page only
		}
	}, []);

	if (isMobile) return { open: undefined, onOpenChange: undefined };
	return { open: stored ?? !isTablet, onOpenChange };
}
