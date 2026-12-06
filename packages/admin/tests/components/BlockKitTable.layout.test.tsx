import type { TableBlock } from "@emdash-cms/blocks";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { BlockKitTable } from "../../src/components/BlockKitTable.js";
import { render } from "../utils/render.js";

/**
 * The filter toolbar of a paged Block Kit table, as the Audit History page sends it: search
 * first, three selects, one date range, Clear filters and Export at the end. It is drawn at the
 * width the admin gives a page's content at each screen size (the screen, less the sidebar, a
 * 57px icon rail on tablets and 16.25rem from 1024px, less the page's 1.5rem padding on each
 * side), light and dark.
 */

const SIDEBAR = 260;
const SIDEBAR_RAIL = 57;
const PAGE_PADDING = 48;
const SCREENS = [375, 768, 1280, 1440] as const;
const THEMES = ["light", "dark"] as const;

function contentWidth(screen: number): number {
	const sidebar = screen >= 1024 ? SIDEBAR : screen >= 768 ? SIDEBAR_RAIL : 0;
	return screen - PAGE_PADDING - sidebar;
}

function historyTable(filters: { who?: string } = {}): TableBlock {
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

interface Box {
	top: number;
	bottom: number;
	left: number;
	right: number;
	height: number;
	width: number;
}

const box = (el: Element): Box => {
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
function rowsOf<T extends { box: Box }>(items: T[]): T[][] {
	const rows: T[][] = [];
	for (const item of items.toSorted((a, b) => a.box.top - b.box.top)) {
		const row = rows.find((r) => Math.abs(r[0]!.box.top - item.box.top) <= 1);
		if (row) row.push(item);
		else rows.push([item]);
	}
	return rows;
}

/** How wide a text is in an element's font. */
function textWidth(text: string, el: Element): number {
	const style = getComputedStyle(el);
	const context = document.createElement("canvas").getContext("2d")!;
	context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	return context.measureText(text).width;
}

async function renderToolbar(screen: number, theme: (typeof THEMES)[number], filters = {}) {
	document.documentElement.dataset.mode = theme;
	await page.viewport(screen, 900);
	const view = await render(
		<div style={{ width: contentWidth(screen) }}>
			<BlockKitTable block={historyTable(filters)} onAction={() => {}} />
		</div>,
	);
	const form = view.getByRole("group", { name: "Filter changes" }).element() as HTMLElement;
	const fields = Array.from(
		form.querySelectorAll<HTMLElement>("[data-emdash-form-field]"),
		(cell) => {
			const control = cell.querySelector<HTMLElement>("input, button")!;
			// Kumo draws an Input's label as <label> and a Select's as a labelling <div>.
			const label = cell.querySelector<HTMLElement>("label, [id$='-label']")!;
			return { id: cell.dataset.emdashFormField!, cell, control, label, box: box(control) };
		},
	);
	const exportButton = view.getByRole("button", { name: "Export CSV" }).element() as HTMLElement;
	return { view, form, fields, exportButton };
}

afterEach(() => {
	delete document.documentElement.dataset.mode;
	localStorage.clear();
});

describe.each(THEMES)("Block Kit filter toolbar, %s", (theme) => {
	it.each(SCREENS)("keeps its controls aligned and even at %ipx", async (screen) => {
		const { form, fields, exportButton } = await renderToolbar(screen, theme);
		const phone = contentWidth(screen) < 26 * 16;
		const expectedHeight = contentWidth(screen) - 24 < 36 * 16 ? 40 : 36;

		// Search comes first.
		expect(fields.map((f) => f.id)).toEqual(["q", "who", "action", "collection", "when"]);

		// One height for every control, and Export matches it.
		for (const field of fields) {
			expect(field.box.height, field.id).toBeCloseTo(expectedHeight, 0);
		}
		expect(box(exportButton).height).toBeCloseTo(expectedHeight, 0);

		// Controls in a row share their top edge, and so do their labels.
		const rows = rowsOf(fields);
		for (const row of rows) {
			const labelTops = row.map((f) => box(f.label).top);
			expect(Math.max(...labelTops) - Math.min(...labelTops)).toBeLessThanOrEqual(1);
		}

		const formBox = box(form);
		// Export always ends the row it is on, never left alone at the start of one.
		expect(box(exportButton).right).toBeCloseTo(formBox.right, 0);
		if (screen >= 1280) {
			// One row, Export at the end of it.
			expect(rows).toHaveLength(1);
			expect(Math.abs(box(exportButton).top - fields[0]!.box.top)).toBeLessThanOrEqual(1);
			expect(box(exportButton).right).toBeCloseTo(formBox.right, 0);
		} else if (phone) {
			// Stacked, full width.
			expect(rows).toHaveLength(fields.length);
			for (const field of fields) expect(field.box.width).toBeCloseTo(formBox.width, 0);
		} else {
			// An even grid, two rows on a tablet: every row is filled edge to edge, no control left
			// alone on a row, and Export ends the second row.
			if (screen === 768) {
				expect(rows).toHaveLength(2);
				expect(Math.abs(box(exportButton).bottom - rows[1]![0]!.box.bottom)).toBeLessThanOrEqual(1);
			}
			const end = box(exportButton);
			for (const row of rows) {
				const left = Math.min(...row.map((f) => f.box.left));
				// Export, at the end of the last row, fills that row's end.
				const shared = Math.abs(end.bottom - row[0]!.box.bottom) <= 1;
				const right = Math.max(...row.map((f) => f.box.right), shared ? end.right : 0);
				expect(left).toBeCloseTo(formBox.left, 0);
				expect(right).toBeCloseTo(formBox.right, 0);
			}
		}

		// The search placeholder is never cut off.
		const search = fields[0]!.control as HTMLInputElement;
		const style = getComputedStyle(search);
		const room =
			search.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		expect(textWidth(search.placeholder, search)).toBeLessThanOrEqual(room);

		// Selects showing "Anyone" read as a value, not a dim placeholder.
		for (const field of fields.filter((f) => ["who", "action", "collection"].includes(f.id))) {
			expect(field.control.querySelector("[data-placeholder]"), field.id).toBeNull();
		}

		// Nothing scrolls sideways.
		const section = form.closest("section")!;
		expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
	});
});

describe("Block Kit filter toolbar, Clear filters", () => {
	it("shows Clear filters only while a filter is set", async () => {
		const empty = await renderToolbar(1280, "light");
		expect(empty.view.getByRole("button", { name: "Clear filters" }).query()).toBeNull();
		await empty.view.unmount();

		const filtered = await renderToolbar(1280, "light", { who: "u1" });
		const clear = filtered.view.getByRole("button", { name: "Clear filters" }).element();
		// It sits above Export on the labels' line, so the row keeps its width.
		expect(box(clear).bottom).toBeLessThanOrEqual(box(filtered.exportButton).top);
	});

	it("gives phones 40px tap targets", async () => {
		const { fields, exportButton } = await renderToolbar(375, "dark", { who: "u1" });
		for (const field of fields) expect(field.box.height).toBeGreaterThanOrEqual(40);
		expect(box(exportButton).height).toBeGreaterThanOrEqual(40);
	});
});

describe("Paged table View menu", () => {
	it("replaces the unlabelled density and column buttons with one labelled menu", async () => {
		const { view } = await renderToolbar(1280, "light");
		const viewButton = view.getByRole("button", { name: "Table view" }).element();
		expect(viewButton.textContent).toContain("View");
		expect(view.getByRole("button", { name: "Columns" }).query()).toBeNull();
		expect(view.getByRole("button", { name: /roomier|compact rows/i }).query()).toBeNull();
	});
});
