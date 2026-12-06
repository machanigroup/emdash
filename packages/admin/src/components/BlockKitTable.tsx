import {
	FormBlockComponent,
	type FilterSheetProps,
	formatTableCell,
	renderElement,
	type ActionElement,
	type TableOverrideProps,
} from "@emdash-cms/blocks";
import { useLingui } from "@lingui/react/macro";

import { DEFAULT_PAGE_SIZES, PagedDataTable, type PagedColumn } from "./PagedDataTable.js";
import { ToolbarFilters } from "./ToolbarFilters.js";

/**
 * Block Kit filters in the admin's Filter sheet: below 36rem of table the search stays in the
 * toolbar and a Filter button, with the number of filters set, opens the rest, with Export in
 * the sheet's footer, so a phone shows the table on its first screen.
 */
function BlockKitFilterSheet({ active, onClear, footer, sheet, children }: FilterSheetProps) {
	return (
		<ToolbarFilters
			active={active}
			onClear={onClear}
			footer={footer}
			sheetContent={sheet}
			breakpoint="xl"
		>
			{children}
		</ToolbarFilters>
	);
}

type Row = Record<string, unknown>;

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
	["year", 365 * 24 * 3600],
	["month", 30 * 24 * 3600],
	["week", 7 * 24 * 3600],
	["day", 24 * 3600],
	["hour", 3600],
	["minute", 60],
];

/** "12 minutes ago" in the admin's language, so it reads in order in Arabic too. */
function relativeTime(value: unknown, locale: string): string {
	if (typeof value !== "string") return "";
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	const seconds = Math.round((date.getTime() - Date.now()) / 1000);
	const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
	for (const [unit, size] of UNITS) {
		if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
	}
	return format.format(0, "second");
}

function rowId(row: Row, key: string, index: number): string {
	const value = row[key];
	return typeof value === "string" || typeof value === "number" ? String(value) : String(index);
}

/** Draws a paginated or openable Block Kit table with the admin's paged table. */
export function BlockKitTable({ block, onAction, resolveLinkTarget }: TableOverrideProps) {
	const { t, i18n } = useLingui();
	const key = block.row_key ?? "id";
	const indexed = block.rows.map((row, index) => ({ row, id: rowId(row, key, index) }));
	const columns: PagedColumn<(typeof indexed)[number]>[] = block.columns.map((column) => ({
		key: column.key,
		label: column.label,
		hideable: column.hideable,
		hiddenByDefault: column.hidden_by_default,
		width: column.width,
		align: column.format === "element" || column.format === "number" ? "end" : "start",
		render: ({ row }) =>
			column.format === "element"
				? row[column.key] != null &&
					renderElement(row[column.key] as ActionElement, onAction, undefined, resolveLinkTarget)
				: column.format === "relative_time"
					? relativeTime(row[column.key], i18n.locale)
					: formatTableCell(row[column.key], column.format),
		title: ({ row }) => {
			const value = row[column.key];
			if (column.format === "relative_time" && typeof value === "string") {
				const date = new Date(value);
				return Number.isNaN(date.getTime()) ? value : date.toLocaleString(i18n.locale);
			}
			return typeof value === "string" ? value : undefined;
		},
	}));
	const pagination = block.pagination;
	const page = (cursor: string | undefined, pageSize = pagination?.page_size) =>
		cursor === undefined
			? undefined
			: () =>
					onAction({
						type: "block_action",
						action_id: block.page_action_id,
						block_id: block.block_id,
						value: { cursor, page_size: pageSize },
					});
	const rowActionId = block.row_action_id;
	const actions = block.actions?.length
		? block.actions.map((action, index) => (
				<span key={index} className="shrink-0">
					{renderElement(action, onAction, undefined, resolveLinkTarget)}
				</span>
			))
		: null;

	return (
		<PagedDataTable
			fill
			label={block.label ?? t`Table`}
			columns={columns}
			rows={indexed}
			rowKey={(entry) => entry.id}
			selectedKey={block.selected_row ?? null}
			preferencesKey={block.block_id ? `block:${block.block_id}` : undefined}
			empty={block.empty_text}
			toolbar={
				block.filters ? (
					<div className="w-full min-w-0">
						<FormBlockComponent
							block={{ ...block.filters, layout: "inline" }}
							onAction={onAction}
							trailing={actions}
							filterSheet={BlockKitFilterSheet}
						/>
					</div>
				) : actions ? (
					<div className="flex w-full flex-wrap items-center justify-end gap-2">{actions}</div>
				) : undefined
			}
			onRowOpen={
				rowActionId
					? (entry) =>
							onAction({
								type: "block_action",
								action_id: rowActionId,
								block_id: block.block_id,
								value: { id: entry.id },
							})
					: undefined
			}
			pagination={
				pagination
					? {
							pageSize: pagination.page_size,
							pageSizes: pagination.page_sizes ?? DEFAULT_PAGE_SIZES,
							summary: pagination.summary,
							onPageSizeChange: (size) =>
								onAction({
									type: "block_action",
									action_id: block.page_action_id,
									block_id: block.block_id,
									value: { cursor: "", page_size: size },
								}),
							onFirst: page(pagination.first),
							onPrevious: page(pagination.previous),
							onNext: page(pagination.next),
							onLast: page(pagination.last),
						}
					: undefined
			}
		/>
	);
}
