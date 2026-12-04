import { Badge } from "@cloudflare/kumo";
import { ArrowDown, ArrowUp } from "@phosphor-icons/react";
import { useContext, useState } from "react";

import { BlockOverridesContext } from "../overrides.js";
import { renderElement } from "../render-element.js";
import type {
	ActionElement,
	BlockInteraction,
	LinkTargetResolver,
	TableBlock,
	TableColumn,
} from "../types.js";
import { cn, formatRelativeTime } from "../utils.js";
import { FormBlockComponent } from "./form.js";

/** A table cell's value drawn in its column's format. Element cells are drawn by the caller. */
export function formatTableCell(value: unknown, format: TableColumn["format"]): React.ReactNode {
	let str: string;
	if (value == null) {
		str = "";
	} else if (typeof value === "string") {
		str = value;
	} else if (typeof value === "number" || typeof value === "boolean") {
		str = String(value);
	} else if (typeof value === "object") {
		str = JSON.stringify(value);
	} else {
		str = "";
	}
	switch (format) {
		case "badge":
			return <Badge>{str}</Badge>;
		case "relative_time":
			return str ? formatRelativeTime(str) : "";
		case "number": {
			const num = Number(value);
			return Number.isNaN(num) ? str : num.toLocaleString();
		}
		case "code":
			return <code className="rounded bg-kumo-tint px-1.5 py-0.5 font-mono text-sm">{str}</code>;
		default:
			return str;
	}
}

export function TableBlockComponent({
	block,
	onAction,
	resolveLinkTarget,
}: {
	block: TableBlock;
	onAction: (interaction: BlockInteraction) => void;
	resolveLinkTarget?: LinkTargetResolver;
}) {
	const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
	const overrides = useContext(BlockOverridesContext);
	if (overrides.table && (block.pagination || block.row_action_id)) {
		const Table = overrides.table;
		return <Table block={block} onAction={onAction} resolveLinkTarget={resolveLinkTarget} />;
	}

	function handleSort(key: string) {
		const next =
			sort?.key === key && sort.dir === "asc"
				? { key, dir: "desc" as const }
				: { key, dir: "asc" as const };
		setSort(next);
		onAction({
			type: "block_action",
			action_id: block.page_action_id,
			block_id: block.block_id,
			value: { sort: next },
		});
	}

	function handleLoadMore() {
		onAction({
			type: "block_action",
			action_id: block.page_action_id,
			block_id: block.block_id,
			value: { cursor: block.next_cursor, sort },
		});
	}

	const toolbar =
		block.filters || block.actions?.length ? (
			<div className="mb-3 flex flex-wrap items-end justify-between gap-2">
				{block.filters && (
					<FormBlockComponent block={{ ...block.filters, layout: "inline" }} onAction={onAction} />
				)}
				{block.actions?.length ? (
					<div className="flex flex-wrap items-center gap-2">
						{block.actions.map((action, index) => (
							<span key={index}>
								{renderElement(action, onAction, undefined, resolveLinkTarget)}
							</span>
						))}
					</div>
				) : null}
			</div>
		) : null;

	if (block.rows.length === 0 && block.empty_text) {
		return (
			<>
				{toolbar}
				<p className="py-4 text-center text-sm text-kumo-subtle">{block.empty_text}</p>
			</>
		);
	}

	// Below 36rem the table can't fit its columns, so each row becomes a card that lists its
	// cells under their column labels.
	return (
		<div className="@container">
			{toolbar}
			<table className="w-full text-start text-sm @max-xl:block">
				<thead className="@max-xl:sr-only">
					<tr className="border-b border-kumo-line">
						{block.columns.map((col) => (
							<th
								key={col.key}
								className={cn(
									"px-3 py-2 text-start text-sm font-medium whitespace-nowrap text-kumo-subtle",
									col.sortable && "cursor-pointer select-none",
									col.format === "element" && "text-end",
								)}
								onClick={col.sortable ? () => handleSort(col.key) : undefined}
							>
								<span className="inline-flex items-center gap-1">
									{col.label}
									{col.sortable &&
										sort?.key === col.key &&
										(sort.dir === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
								</span>
							</th>
						))}
					</tr>
				</thead>
				<tbody className="@max-xl:block">
					{block.rows.map((row, i) => (
						<tr
							key={i}
							className="border-b border-kumo-line last:border-0 @max-xl:grid @max-xl:gap-1.5 @max-xl:py-3"
						>
							{block.columns.map((col) => (
								<td
									key={col.key}
									data-label={col.format === "element" ? undefined : col.label}
									className={cn(
										"min-w-0 px-3 py-2 wrap-anywhere text-kumo-default @max-xl:flex @max-xl:items-baseline @max-xl:gap-3 @max-xl:py-0",
										col.format === "element" && "text-end @max-xl:text-start",
										col.format !== "element" &&
											"@max-xl:before:w-28 @max-xl:before:shrink-0 @max-xl:before:text-kumo-subtle @max-xl:before:content-[attr(data-label)]",
									)}
								>
									{col.format === "element"
										? row[col.key] != null &&
											renderElement(
												row[col.key] as ActionElement,
												onAction,
												undefined,
												resolveLinkTarget,
											)
										: formatTableCell(row[col.key], col.format)}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
			{block.pagination && (
				<div className="mt-2 flex justify-center gap-4">
					{(["previous", "next"] as const).map((key) => {
						const cursor = block.pagination?.[key];
						if (cursor === undefined) return null;
						return (
							<button
								key={key}
								type="button"
								onClick={() =>
									onAction({
										type: "block_action",
										action_id: block.page_action_id,
										block_id: block.block_id,
										value: { cursor, page_size: block.pagination?.page_size },
									})
								}
								className="text-sm text-kumo-link hover:underline"
							>
								{key === "previous" ? "Previous" : "Next"}
							</button>
						);
					})}
				</div>
			)}
			{block.next_cursor && !block.pagination && (
				<div className="mt-2 flex justify-center">
					<button
						type="button"
						onClick={handleLoadMore}
						className="text-sm text-kumo-link hover:underline"
					>
						Load more
					</button>
				</div>
			)}
		</div>
	);
}
