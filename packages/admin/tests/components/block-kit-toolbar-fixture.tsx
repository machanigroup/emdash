import type { TableBlock } from "@emdash-cms/blocks";
import { page } from "vitest/browser";

import { BlockKitTable } from "../../src/components/BlockKitTable.js";
import { render } from "../utils/render.js";

/**
 * The filter toolbar of a paged Block Kit table, as the Audit History page sends it: search
 * first, three selects, one date range, Clear filters and Export at the end; on a phone, the
 * search and a Filter button that opens the rest in a sheet. It is drawn at the
 * width the admin gives a page's content at each screen size (the screen, less the sidebar, a
 * 57px icon rail on tablets and 16.25rem from 1024px, less the page's 1.5rem padding on each
 * side), light and dark.
 */

export const SIDEBAR = 260;
export const SIDEBAR_RAIL = 57;
export const PAGE_PADDING = 48;
/** Screens whose toolbar shows every filter; phones get the Filter sheet. */
export const SCREENS = [768, 1280, 1440] as const;
export const THEMES = ["light", "dark"] as const;

export function contentWidth(screen: number): number {
	const sidebar = screen >= 1024 ? SIDEBAR : screen >= 768 ? SIDEBAR_RAIL : 0;
	return screen - PAGE_PADDING - sidebar;
}

export function historyTable(filters: { who?: string } = {}): TableBlock {
	return {
		type: "table",
		block_id: "history",
		label: "Audit history",
		page_action_id: "history_page",
		row_action_id: "open_entry",
		filters: {
			type: "form",
			block_id: "filters",
			auto_submit: true,
			clearable: true,
			fields: [
				{
					type: "text_input",
					action_id: "q",
					label: "Search",
					placeholder: "Entry, person or collection",
					initial_value: "",
				},
				{
					type: "select",
					action_id: "who",
					label: "Person",
					options: [
						{ label: "Anyone", value: "" },
						{ label: "Priya Raman", value: "u1" },
					],
					initial_value: filters.who ?? "",
				},
				{
					type: "select",
					action_id: "action",
					label: "Action",
					options: [
						{ label: "Any action", value: "" },
						{ label: "Published", value: "publish" },
					],
					initial_value: "",
				},
				{
					type: "select",
					action_id: "collection",
					label: "Collection",
					options: [
						{ label: "Any collection", value: "" },
						{ label: "Stories", value: "stories" },
					],
					initial_value: "",
				},
				{ type: "date_range", action_id: "when", label: "Date", placeholder: "Any date" },
			],
			submit: { label: "Filter changes", action_id: "filter" },
		},
		actions: [{ type: "button", label: "Export CSV", action_id: "export_csv", style: "secondary" }],
		columns: [
			{ key: "when", label: "When", format: "relative_time", width: "8rem" },
			{ key: "change", label: "Change" },
			{ key: "action", label: "Action", format: "badge", width: "8rem" },
		],
		rows: Array.from({ length: 30 }, (_, i) => ({
			id: `e${i}`,
			when: new Date(Date.UTC(2026, 11, 1, 12, i)).toISOString(),
			change: `Priya published “Annual report ${i + 1}” in Stories`,
			action: "Published",
		})),
		pagination: { page_size: 50, summary: "1–30 of 30", first: "", next: "c2" },
	};
}

export interface Box {
	top: number;
	bottom: number;
	left: number;
	right: number;
	height: number;
	width: number;
}

export const box = (el: Element): Box => {
	const r = el.getBoundingClientRect();
	return {
		top: r.top,
		bottom: r.bottom,
		left: r.left,
		right: r.right,
		height: r.height,
		width: r.width,
	};
};

/** Groups boxes whose tops are within a pixel into rows, top to bottom. */
export function rowsOf<T extends { box: Box }>(items: T[]): T[][] {
	const rows: T[][] = [];
	for (const item of items.toSorted((a, b) => a.box.top - b.box.top)) {
		const row = rows.find((r) => Math.abs(r[0]!.box.top - item.box.top) <= 1);
		if (row) row.push(item);
		else rows.push([item]);
	}
	return rows;
}

/** How wide a text is in an element's font. */
export function textWidth(text: string, el: Element): number {
	const style = getComputedStyle(el);
	const context = document.createElement("canvas").getContext("2d")!;
	context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	return context.measureText(text).width;
}

export async function renderToolbar(
	screen: number,
	theme: (typeof THEMES)[number],
	filters = {},
	height = 900,
) {
	document.documentElement.dataset.mode = theme;
	await page.viewport(screen, height);
	const view = await render(
		<div style={{ width: contentWidth(screen) }}>
			<BlockKitTable block={historyTable(filters)} onAction={() => {}} />
		</div>,
	);
	const form = view.getByRole("group", { name: "Filter changes" }).element() as HTMLElement;
	// On a phone the fields after the search are in the Filter sheet, so only visible cells count.
	const cells = [...form.querySelectorAll<HTMLElement>("[data-emdash-form-field]")].filter((cell) =>
		cell.checkVisibility(),
	);
	const fields = Array.from(cells, (cell) => {
		const control = cell.querySelector<HTMLElement>("input, button")!;
		// Kumo draws an Input's label as <label> and a Select's as a labelling <div>.
		const label = cell.querySelector<HTMLElement>("label, [id$='-label']")!;
		return { id: cell.dataset.emdashFormField!, cell, control, label, box: box(control) };
	});
	const exportButton = [...form.querySelectorAll<HTMLElement>("button")].find(
		(button) => button.textContent === "Export CSV" && button.checkVisibility(),
	)!;
	return { view, form, fields, exportButton };
}
