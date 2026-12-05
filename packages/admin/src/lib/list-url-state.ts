import { useLingui } from "@lingui/react/macro";
import { useRouter } from "@tanstack/react-router";
import * as React from "react";

import { DEFAULT_PAGE_SIZES, type CursorPagination } from "../components/PagedDataTable.js";

export const DEFAULT_PAGE_SIZE = 50;

interface ListHistory {
	readonly location: { pathname: string; search: string; hash: string };
	subscribe: (listener: () => void) => () => void;
	push: (href: string) => void;
	replace: (href: string) => void;
}

const windowListeners = new Set<() => void>();

/** Used where no router is mounted, such as a component rendered on its own. */
const windowHistory: ListHistory = {
	get location() {
		return window.location;
	},
	subscribe(listener) {
		windowListeners.add(listener);
		window.addEventListener("popstate", listener);
		return () => {
			windowListeners.delete(listener);
			window.removeEventListener("popstate", listener);
		};
	},
	push(href) {
		window.history.pushState(window.history.state, "", href);
		for (const listener of windowListeners) listener();
	},
	replace(href) {
		window.history.replaceState(window.history.state, "", href);
		for (const listener of windowListeners) listener();
	},
};

export type ListQueryPatch = Record<string, string | number | null | undefined>;

export interface ListUrlState {
	/** The query parameter's value, or "" when it isn't set. */
	get: (key: string) => string;
	/**
	 * Writes parameters to the URL; null, undefined and "" remove one. Filters replace the
	 * current history entry; pass `push` for a new page, so Back returns to the one before.
	 */
	set: (patch: ListQueryPatch, options?: { push?: boolean }) => void;
}

/**
 * A list's page, page size and filters, kept in the URL's query so the list can be reloaded,
 * bookmarked and shared where it was.
 */
export function useListUrlState(): ListUrlState {
	const router = useRouter({ warn: false });
	const history: ListHistory = router?.history ?? windowHistory;
	const search = React.useSyncExternalStore(
		history.subscribe,
		() => history.location.search,
		() => "",
	);
	const params = React.useMemo(() => new URLSearchParams(search), [search]);
	const get = React.useCallback((key: string) => params.get(key) ?? "", [params]);
	const set = React.useCallback(
		(patch: ListQueryPatch, options?: { push?: boolean }) => {
			const { pathname, search: current, hash } = history.location;
			const next = new URLSearchParams(current);
			for (const [key, value] of Object.entries(patch)) {
				if (value === null || value === undefined || value === "") next.delete(key);
				else next.set(key, String(value));
			}
			const query = next.toString();
			if (query === new URLSearchParams(current).toString()) return;
			const href = `${pathname}${query ? `?${query}` : ""}${hash}`;
			if (options?.push) history.push(href);
			else history.replace(href);
		},
		[history],
	);
	return { get, set };
}

/** The page size in the URL's `limit`, when it is one the table offers; otherwise 50. */
export function pageSizeFrom(state: ListUrlState, sizes: readonly number[] = DEFAULT_PAGE_SIZES) {
	const size = Number(state.get("limit"));
	return sizes.includes(size) ? size : DEFAULT_PAGE_SIZE;
}

/**
 * Where each cursor page was reached from, by list, so Previous and the row numbers work
 * after Next. A page opened from a link starts without them, and First is then the way back.
 */
const trails = new Map<string, Map<string, { previous: string; index: number }>>();

function trailFor(key: string) {
	let trail = trails.get(key);
	if (!trail) {
		trail = new Map();
		trails.set(key, trail);
	}
	return trail;
}

function useRange() {
	const { t, i18n } = useLingui();
	return (start: number, end: number, total?: number) => {
		const from = i18n.number(start);
		const to = i18n.number(end);
		if (total === undefined) return t`${from}–${to}`;
		const of = i18n.number(total);
		return t`${from}–${to} of ${of}`;
	};
}

/** The cursor and page size in the URL, for fetching the current page of a cursor-paged list. */
export function cursorQuery(state: ListUrlState): { cursor: string | undefined; limit: number } {
	return { cursor: state.get("cursor") || undefined, limit: pageSizeFrom(state) };
}

/**
 * Pagination for a list the server pages with cursors. The current cursor and page size are
 * in the URL (`cursor`, `limit`); `listKey` names the list and its filters.
 */
export function useCursorPages({
	state,
	listKey,
	nextCursor,
	shown,
}: {
	state: ListUrlState;
	listKey: string;
	nextCursor: string | undefined;
	/** How many rows the current page has. */
	shown: number;
}): CursorPagination {
	const range = useRange();
	const { cursor, limit } = cursorQuery(state);
	const trail = trailFor(`${listKey}|${limit}`);
	const here = cursor ? trail.get(cursor) : { previous: "", index: 0 };
	const start = here ? here.index * limit + 1 : undefined;
	return {
		pageSize: limit,
		onPageSizeChange: (size) =>
			state.set({ limit: size === DEFAULT_PAGE_SIZE ? null : size, cursor: null }),
		onFirst: cursor ? () => state.set({ cursor: null }, { push: true }) : undefined,
		onPrevious:
			cursor && here
				? () => state.set({ cursor: here.previous || null }, { push: true })
				: undefined,
		onNext: nextCursor
			? () => {
					trail.set(nextCursor, { previous: cursor ?? "", index: (here?.index ?? 0) + 1 });
					state.set({ cursor: nextCursor }, { push: true });
				}
			: undefined,
		summary: start !== undefined && shown > 0 ? range(start, start + shown - 1) : undefined,
	};
}

/**
 * Pagination for rows that are already loaded, such as a list the page needs whole. The page
 * number and size are in the URL (`page`, `limit`).
 */
export function useLoadedPages<Row>({
	state,
	rows,
	pageParam = "page",
	limitParam = "limit",
}: {
	state: ListUrlState;
	rows: readonly Row[];
	/** Query parameter names, for a screen with more than one list. */
	pageParam?: string;
	limitParam?: string;
}): { rows: Row[]; pagination: CursorPagination } {
	const range = useRange();
	const size = Number(state.get(limitParam));
	const limit = (DEFAULT_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE;
	const pages = Math.max(1, Math.ceil(rows.length / limit));
	const requested = Number.parseInt(state.get(pageParam), 10);
	const page = Number.isSafeInteger(requested) ? Math.min(Math.max(requested, 1), pages) : 1;
	const go = (next: number) => state.set({ [pageParam]: next === 1 ? null : next }, { push: true });
	const start = (page - 1) * limit;
	const visible = rows.slice(start, start + limit);
	return {
		rows: visible,
		pagination: {
			pageSize: limit,
			onPageSizeChange: (next) =>
				state.set({ [limitParam]: next === DEFAULT_PAGE_SIZE ? null : next, [pageParam]: null }),
			onFirst: page > 1 ? () => go(1) : undefined,
			onPrevious: page > 1 ? () => go(page - 1) : undefined,
			onNext: page < pages ? () => go(page + 1) : undefined,
			onLast: page < pages ? () => go(pages) : undefined,
			summary:
				visible.length > 0 ? range(start + 1, start + visible.length, rows.length) : undefined,
		},
	};
}
