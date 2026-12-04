import {
	FormBlockComponent,
	formatTableCell,
	renderElement,
	type ActionElement,
	type TableOverrideProps,
} from "@emdash-cms/blocks";
import { useLingui } from "@lingui/react/macro";

import { DEFAULT_PAGE_SIZES, PagedDataTable, type PagedColumn } from "./PagedDataTable.js";

type Row = Record<string, unknown>;

function rowId(row: Row, key: string, index: number): string {
	const value = row[key];
	return typeof value === "string" || typeof value === "number" ? String(value) : String(index);
}

/** Draws a paginated or openable Block Kit table with the admin's paged table. */
export function BlockKitTable({ block, onAction, resolveLinkTarget }: TableOverrideProps) {
	const { t } = useLingui();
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
				: formatTableCell(row[column.key], column.format),
		title: ({ row }) => {
			const value = row[column.key];
			return typeof value === "string" && column.format !== "relative_time" ? value : undefined;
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

	return (
		<PagedDataTable
			label={block.label ?? t`Table`}
			columns={columns}
			rows={indexed}
			rowKey={(entry) => entry.id}
			selectedKey={block.selected_row ?? null}
			preferencesKey={block.block_id ? `block:${block.block_id}` : undefined}
			empty={block.empty_text}
			toolbar={
				block.filters || block.actions?.length ? (
					<>
						{block.filters && (
							<div className="min-w-0 flex-1">
								<FormBlockComponent
									block={{ ...block.filters, layout: "inline" }}
									onAction={onAction}
								/>
							</div>
						)}
						{block.actions?.map((action, index) => (
							<span key={index} className="shrink-0">
								{renderElement(action, onAction, undefined, resolveLinkTarget)}
							</span>
						))}
					</>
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
