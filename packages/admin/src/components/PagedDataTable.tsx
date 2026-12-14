import { Button, DropdownMenu, Loader, Select } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import {
	CaretDoubleLeft,
	CaretDoubleRight,
	CaretLeft,
	CaretRight,
	SlidersHorizontal,
} from "@phosphor-icons/react";
import * as React from "react";

import { cn } from "../lib/utils.js";
import { keepRowFocus } from "./DataTable.js";

export type TableDensity = "compact" | "comfortable";

export const DEFAULT_PAGE_SIZES = [25, 50, 100] as const;

export interface PagedColumn<Row> {
	key: string;
	label: string;
	render: (row: Row) => React.ReactNode;
	/** Text shown when a truncated cell is hovered. Defaults to the cell's text. */
	title?: (row: Row) => string | undefined;
	/** Whether the column can be hidden from the Columns menu. */
	hideable?: boolean;
	/** Hidden until shown from the Columns menu. */
	hiddenByDefault?: boolean;
	align?: "start" | "end";
	/** A CSS width such as `8rem`; other columns share the rest. */
	width?: string;
	/**
	 * Holds the row's controls, such as its actions menu. On phones they sit beside the card's
	 * open button rather than inside it, so they can be reached on their own.
	 */
	actions?: boolean;
}

/**
 * Cursor pagination: each control is offered when its handler is given. The server decides
 * what the first, previous, next and last pages are, so no page needs an offset.
 */
export interface CursorPagination {
	pageSize: number;
	pageSizes?: readonly number[];
	onPageSizeChange: (pageSize: number) => void;
	onFirst?: () => void;
	onPrevious?: () => void;
	onNext?: () => void;
	onLast?: () => void;
	/** Where the page is, such as "51–100 of 1,203". */
	summary?: string;
}

export interface PagedDataTableProps<Row> {
	/** The table's accessible name. */
	label: string;
	columns: PagedColumn<Row>[];
	rows: Row[];
	rowKey: (row: Row) => string;
	/** Opens a row's details, such as in a side panel. Rows then open on click or Enter. */
	onRowOpen?: (row: Row) => void;
	/**
	 * What a row shows as a card below 28rem of width, such as a sentence and a line of details.
	 * Defaults to the first column's value over the other columns' labels and values.
	 */
	card?: (row: Row) => React.ReactNode;
	/** Label for the button that opens a row on phones and for screen readers. */
	openLabel?: (row: Row) => string;
	selectedKey?: string | null;
	pagination?: CursorPagination;
	loading?: boolean;
	/** Shown in place of the rows when there are none, at the table's height. */
	empty?: React.ReactNode;
	/** Filters and search, kept above the rows while they scroll. */
	toolbar?: React.ReactNode;
	/** Remembers density and hidden columns in this browser under this name. */
	preferencesKey?: string;
	/**
	 * Grows a paged table to the bottom of the screen, so a page with a table fits one screen at
	 * any height and taller screens show more rows. The rows keep at least 16rem.
	 */
	fill?: boolean;
	className?: string;
}

interface Preferences {
	density: TableDensity;
	hidden: string[] | null;
}

function readPreferences(key: string | undefined): Preferences {
	const fallback: Preferences = { density: "compact", hidden: null };
	if (!key || typeof localStorage === "undefined") return fallback;
	try {
		const raw: unknown = JSON.parse(localStorage.getItem(`emdash:table:${key}`) ?? "null");
		if (typeof raw !== "object" || raw === null) return fallback;
		const record = raw as Record<string, unknown>;
		return {
			density: record.density === "comfortable" ? "comfortable" : "compact",
			hidden: Array.isArray(record.hidden)
				? record.hidden.filter((entry): entry is string => typeof entry === "string")
				: null,
		};
	} catch {
		return fallback;
	}
}

function usePreferences(key: string | undefined) {
	const [preferences, setPreferences] = React.useState(() => readPreferences(key));
	const update = React.useCallback(
		(next: Preferences) => {
			setPreferences(next);
			if (!key) return;
			try {
				localStorage.setItem(`emdash:table:${key}`, JSON.stringify(next));
			} catch {
				// Private browsing can refuse storage; the choice still applies until reload.
			}
		},
		[key],
	);
	return [preferences, update] as const;
}

/** Space left under a filling table for the page's bottom padding. */
const FILL_GAP = 24;
/** The least a filling table's rows get: 16rem. */
const FILL_MIN_ROWS = 256;

/**
 * Sets the height of a table's rows so the table ends at the bottom of the screen. The rows'
 * top is measured as if the page were scrolled to the start, so scrolling doesn't change the
 * height, and it is measured again when the screen or what sits above the rows, such as a
 * toolbar showing its filters, changes size. What comes after the rows, the page controls, is
 * left room for, so it is never cut off.
 */
function useFillHeight(enabled: boolean) {
	const [element, setElement] = React.useState<HTMLElement | null>(null);
	React.useLayoutEffect(() => {
		if (!enabled || !element) return;
		const scroller = element.closest("main");
		const update = () => {
			const top =
				element.getBoundingClientRect().top + (scroller ? scroller.scrollTop : window.scrollY);
			const padding = scroller
				? Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0
				: 0;
			let after = 0;
			for (let next = element.nextElementSibling; next; next = next.nextElementSibling) {
				after += next.getBoundingClientRect().height;
			}
			const frame = element.parentElement;
			const border = frame ? Number.parseFloat(getComputedStyle(frame).borderBottomWidth) || 0 : 0;
			const height = Math.max(
				FILL_MIN_ROWS,
				window.innerHeight - top - after - border - padding - FILL_GAP,
			);
			element.style.height = `${Math.floor(height)}px`;
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(scroller?.firstElementChild ?? document.body);
		if (element.parentElement) observer.observe(element.parentElement);
		window.addEventListener("resize", update);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", update);
			element.style.height = "";
		};
	}, [enabled, element]);
	return setElement;
}

function cellText(node: React.ReactNode): string | undefined {
	if (typeof node === "string" || typeof node === "number") return String(node);
	return undefined;
}

/**
 * A compact, paginated table: one line per row, a sticky header and toolbar, page size and
 * first, previous, next and last page controls, a Columns menu and a density switch. Rows open
 * their details through `onRowOpen`, so long content stays out of the row. Below 28rem of
 * width, rows become cards. The rows scroll inside a fixed height, so loading, empty and full
 * pages keep the same size; a table without pages is as tall as its rows, up to that height.
 */
export function PagedDataTable<Row>({
	label,
	columns,
	rows,
	rowKey,
	onRowOpen,
	card,
	openLabel,
	selectedKey,
	pagination,
	loading = false,
	empty,
	toolbar,
	preferencesKey,
	fill = false,
	className,
}: PagedDataTableProps<Row>) {
	const fillRef = useFillHeight(fill && pagination !== undefined);
	// When the row holding keyboard focus leaves, focus moves to the row that takes its place,
	// as in DataTable.
	const [tableElement, setTableElement] = React.useState<HTMLTableElement | null>(null);
	React.useEffect(() => (tableElement ? keepRowFocus(tableElement) : undefined), [tableElement]);
	const { t } = useLingui();
	const [preferences, setPreferences] = usePreferences(preferencesKey);
	const hidden = new Set(
		preferences.hidden ??
			columns.filter((column) => column.hiddenByDefault).map((column) => column.key),
	);
	const shown = columns.filter((column) => !column.hideable || !hidden.has(column.key));
	const hideable = columns.filter((column) => column.hideable);
	const compact = preferences.density === "compact";
	const [primary, ...others] = shown;
	const rest = others.filter((column) => !column.actions);
	const actionColumns = others.filter((column) => column.actions);

	const toggleColumn = (key: string, visible: boolean) => {
		const next = new Set(hidden);
		if (visible) next.delete(key);
		else next.add(key);
		setPreferences({ ...preferences, hidden: [...next] });
	};

	const view = (
		<ViewMenu
			density={preferences.density}
			onDensityChange={(density) => setPreferences({ ...preferences, density })}
			columns={hideable}
			hidden={hidden}
			onToggleColumn={toggleColumn}
		/>
	);

	const state =
		loading && rows.length === 0 ? (
			<div className="flex h-full items-center justify-center">
				<Loader aria-label={t`Loading...`} className="text-kumo-subtle" />
			</div>
		) : rows.length === 0 ? (
			<div className="flex h-full items-center justify-center p-6 text-center text-sm text-kumo-subtle">
				{empty ?? t`Nothing to show`}
			</div>
		) : null;

	return (
		<section
			aria-label={label}
			aria-busy={loading || undefined}
			className={cn(
				"@container flex min-w-0 flex-col overflow-hidden rounded-xl bg-kumo-elevated ring ring-kumo-line",
				className,
			)}
		>
			{(toolbar || !pagination) && (
				<div className="flex flex-wrap items-end gap-2 border-b border-kumo-line px-3 py-2">
					<div className="flex min-w-0 flex-1 flex-wrap items-end gap-2">{toolbar}</div>
					{/* Without a page bar, the View menu sits at the end of the toolbar. */}
					{!pagination && <div className="flex shrink-0 items-center">{view}</div>}
				</div>
			)}

			<div
				ref={fillRef}
				className={cn(
					"relative overflow-y-auto",
					fill && pagination
						? "min-h-64"
						: pagination
							? "h-[min(62dvh,36rem)] min-h-64"
							: "max-h-[min(62dvh,36rem)]",
					!pagination && rows.length === 0 && "min-h-32",
				)}
			>
				{state ?? (
					<>
						<table
							ref={setTableElement}
							className="w-full table-fixed border-separate border-spacing-0 text-sm @max-md:hidden"
						>
							<thead className="sticky top-0 z-10 bg-kumo-elevated">
								<tr>
									{shown.map((column) => (
										<th
											key={column.key}
											scope="col"
											style={column.width ? { width: column.width } : undefined}
											className={cn(
												"truncate border-b border-kumo-line px-3 py-2 font-normal text-kumo-subtle",
												column.align === "end" ? "text-end" : "text-start",
											)}
										>
											{column.label}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{rows.map((row) => {
									const key = rowKey(row);
									const selected = key === selectedKey;
									return (
										<tr
											key={key}
											data-selected={selected || undefined}
											onClick={
												onRowOpen
													? (event) => {
															if ((event.target as Element).closest("a, button, [role=menu]"))
																return;
															onRowOpen(row);
														}
													: undefined
											}
											className={cn(
												"bg-kumo-base",
												onRowOpen && "cursor-pointer hover:bg-kumo-tint/40",
												selected && "bg-kumo-tint",
											)}
										>
											{shown.map((column, index) => {
												// Each value keeps its own direction and is cut off at its own end, so an English
												// title in a right-to-left table loses its last words, not its first.
												const content = (
													<bdi
														className={cn(
															"block truncate",
															column.align === "end"
																? "text-right [[dir=rtl]_&]:text-left"
																: "text-left [[dir=rtl]_&]:text-right",
														)}
													>
														{column.render(row)}
													</bdi>
												);
												const title = column.title?.(row) ?? cellText(column.render(row));
												return (
													<td
														key={column.key}
														title={title}
														className={cn(
															"max-w-0 truncate border-b border-kumo-line px-3 text-kumo-default",
															compact ? "py-1.5" : "py-3",
															column.align === "end" ? "text-end" : "text-start",
														)}
													>
														{index === 0 && onRowOpen ? (
															<button
																type="button"
																className="max-w-full cursor-pointer truncate text-start font-medium hover:text-kumo-link"
																aria-label={openLabel?.(row)}
																onClick={() => onRowOpen(row)}
															>
																{content}
															</button>
														) : (
															content
														)}
													</td>
												);
											})}
										</tr>
									);
								})}
							</tbody>
						</table>

						<ul className="hidden flex-col @max-md:flex">
							{rows.map((row) => {
								const key = rowKey(row);
								const controls = actionColumns.map((column) => (
									<React.Fragment key={column.key}>{column.render(row)}</React.Fragment>
								));
								const body = card ? (
									card(row)
								) : (
									<>
										<span className="block truncate font-medium text-kumo-default">
											<bdi>{primary?.render(row)}</bdi>
										</span>
										{rest.map((column) => (
											<span key={column.key} className="flex min-w-0 gap-2 text-xs">
												<span className="shrink-0 text-kumo-subtle">{column.label}</span>
												<span className="min-w-0 truncate text-kumo-default">
													<bdi>{column.render(row)}</bdi>
												</span>
											</span>
										))}
									</>
								);
								return (
									<li
										key={key}
										data-selected={key === selectedKey || undefined}
										className="relative flex min-w-0 items-start gap-2 border-b border-kumo-line bg-kumo-base px-3 py-2.5 data-selected:bg-kumo-tint"
									>
										{/* The open button covers the whole card, and the row's controls sit above it
										    as its siblings, so each can be reached and named on its own. */}
										{onRowOpen ? (
											<button
												type="button"
												aria-label={openLabel?.(row)}
												onClick={() => onRowOpen(row)}
												className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 text-start text-sm outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-kumo-brand"
											>
												{body}
											</button>
										) : (
											<div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">{body}</div>
										)}
										{controls.length > 0 && (
											<div className="relative z-10 flex shrink-0 items-center gap-1">
												{controls}
											</div>
										)}
									</li>
								);
							})}
						</ul>
					</>
				)}
				{loading && rows.length > 0 && (
					<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-kumo-base/40">
						<Loader aria-label={t`Loading...`} className="text-kumo-subtle" />
					</div>
				)}
			</div>

			{pagination && <PaginationBar pagination={pagination} disabled={loading} view={view} />}
		</section>
	);
}

/**
 * One labelled menu for how the table looks: row density and which columns show. It replaces
 * two unlabelled icon buttons, so the toolbar keeps its width for filters.
 */
function ViewMenu<Row>({
	density,
	onDensityChange,
	columns,
	hidden,
	onToggleColumn,
}: {
	density: TableDensity;
	onDensityChange: (density: TableDensity) => void;
	columns: PagedColumn<Row>[];
	hidden: Set<string>;
	onToggleColumn: (key: string, visible: boolean) => void;
}) {
	const { t } = useLingui();
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={
					<Button
						variant="ghost"
						size="sm"
						icon={<SlidersHorizontal aria-hidden="true" />}
						aria-label={t`Table view`}
					/>
				}
			>
				{t`View`}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="end">
				<DropdownMenu.Group>
					<DropdownMenu.Label>{t`Rows`}</DropdownMenu.Label>
					<DropdownMenu.RadioGroup
						value={density}
						onValueChange={(value) =>
							onDensityChange(value === "comfortable" ? "comfortable" : "compact")
						}
					>
						<DropdownMenu.RadioItem value="compact" closeOnClick={false}>
							{t`Compact`}
						</DropdownMenu.RadioItem>
						<DropdownMenu.RadioItem value="comfortable" closeOnClick={false}>
							{t`Roomy`}
						</DropdownMenu.RadioItem>
					</DropdownMenu.RadioGroup>
				</DropdownMenu.Group>
				{columns.length > 0 && (
					<>
						<DropdownMenu.Separator />
						<DropdownMenu.Group>
							<DropdownMenu.Label>{t`Columns`}</DropdownMenu.Label>
							{columns.map((column) => (
								<DropdownMenu.CheckboxItem
									key={column.key}
									checked={!hidden.has(column.key)}
									closeOnClick={false}
									onCheckedChange={(checked) => onToggleColumn(column.key, checked)}
								>
									{column.label}
								</DropdownMenu.CheckboxItem>
							))}
						</DropdownMenu.Group>
					</>
				)}
			</DropdownMenu.Content>
		</DropdownMenu>
	);
}

function PaginationBar({
	pagination,
	disabled,
	view,
}: {
	pagination: CursorPagination;
	disabled: boolean;
	/** The View menu, drawn before the page size. */
	view?: React.ReactNode;
}) {
	const { t } = useLingui();
	const sizes = pagination.pageSizes ?? DEFAULT_PAGE_SIZES;
	const control = (
		labelText: string,
		icon: React.ReactNode,
		handler: (() => void) | undefined,
		edge = false,
	) => (
		<Button
			variant="ghost"
			size="sm"
			shape="square"
			aria-label={labelText}
			disabled={disabled || !handler}
			onClick={handler}
			className={cn("rtl:[&_svg]:-scale-x-100", edge && "@max-md:hidden")}
		>
			{icon}
		</Button>
	);
	return (
		<nav
			aria-label={t`Pages`}
			className="flex items-center justify-between gap-2 border-t border-kumo-line px-3 py-1.5"
		>
			<span role="status" className="min-w-0 flex-1 truncate text-sm text-kumo-subtle">
				{pagination.summary ?? ""}
			</span>
			<div className="flex items-center gap-1">
				{view && <div className="@max-md:hidden">{view}</div>}
				<div className="w-24 @max-md:hidden">
					<Select
						size="sm"
						aria-label={t`Rows per page`}
						value={String(pagination.pageSize)}
						disabled={disabled}
						onValueChange={(value) => value !== null && pagination.onPageSizeChange(Number(value))}
						items={Object.fromEntries(sizes.map((size) => [String(size), t`${size} rows`]))}
					/>
				</div>
				{control(
					t`First page`,
					<CaretDoubleLeft aria-hidden="true" size={16} />,
					pagination.onFirst,
					true,
				)}
				{control(
					t`Previous page`,
					<CaretLeft aria-hidden="true" size={16} />,
					pagination.onPrevious,
				)}
				{control(t`Next page`, <CaretRight aria-hidden="true" size={16} />, pagination.onNext)}
				{control(
					t`Last page`,
					<CaretDoubleRight aria-hidden="true" size={16} />,
					pagination.onLast,
					true,
				)}
			</div>
		</nav>
	);
}
