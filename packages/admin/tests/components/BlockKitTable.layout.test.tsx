import { afterEach, describe, expect, it } from "vitest";

import "../../dist/styles.css";
import {
	box,
	rowsOf,
	SCREENS,
	textWidth,
	THEMES,
	renderToolbar,
} from "./block-kit-toolbar-fixture.js";

afterEach(() => {
	delete document.documentElement.dataset.mode;
	localStorage.clear();
});

describe.each(THEMES)("Block Kit filter toolbar, %s", (theme) => {
	it.each(SCREENS)("keeps its controls aligned and even at %ipx", async (screen) => {
		const { form, fields, exportButton } = await renderToolbar(screen, theme);
		const expectedHeight = 36;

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
		} else {
			// An even grid, two rows on a tablet: every row is filled edge to edge, no control left
			// alone on a row, and Export ends the second row.
			if (screen === 768) {
				expect(rows).toHaveLength(2);
				expect(Math.abs(box(exportButton).bottom - rows[1]![0]!.box.bottom)).toBeLessThanOrEqual(1);
				// The rows line up as a grid: Collection and Date are as wide as Person and Action,
				// and together span the search above them.
				const at = (id: string) => fields.find((f) => f.id === id)!.box;
				expect(at("collection").width).toBeCloseTo(at("who").width, 0);
				expect(at("when").width).toBeCloseTo(at("action").width, 0);
				expect(at("collection").left).toBeCloseTo(at("q").left, 0);
				expect(at("when").right).toBeCloseTo(at("q").right, 0);
				expect(at("who").left - at("q").right).toBeCloseTo(
					at("when").left - at("collection").right,
					0,
				);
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
		const section = form.closest(".\\@container")!;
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
});
