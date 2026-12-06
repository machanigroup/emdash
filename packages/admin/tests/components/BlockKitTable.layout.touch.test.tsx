import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../dist/styles.css";
import { box, THEMES, renderToolbar } from "./block-kit-toolbar-fixture.js";

/** The Audit History toolbar on a 375 x 667 touch screen: the search, a Filter button and the sheet. */

afterEach(() => {
	delete document.documentElement.dataset.mode;
	localStorage.clear();
});

describe.each(THEMES)("Block Kit filter toolbar on a phone, %s", (theme) => {
	it("keeps the search beside a Filter button and shows the table on the first screen", async () => {
		const { view, form, fields } = await renderToolbar(375, theme, { who: "u1" }, 667);
		const formBox = box(form);
		expect(fields.map((f) => f.id)).toEqual(["q"]);
		const filter = view.getByRole("button", { name: /^Filter/ }).element();
		const search = fields[0]!.box;
		// One row: the search and the button share their bottom edge and fill the width.
		expect(Math.abs(box(filter).bottom - search.bottom)).toBeLessThanOrEqual(1);
		expect(search.left).toBeCloseTo(formBox.left, 0);
		expect(box(filter).right).toBeCloseTo(formBox.right, 0);
		// 40px tap targets.
		expect(search.height).toBeGreaterThanOrEqual(40);
		expect(box(filter).height).toBeGreaterThanOrEqual(40);
		// The button counts the filters set in the sheet.
		expect(filter.textContent).toContain("1");
		// The first rows of the table are on the first screen.
		const firstRow = form.closest("section")!.querySelector("li")!;
		expect(box(firstRow).bottom).toBeLessThan(667);
		// Nothing scrolls sideways.
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

		// The sheet holds the other filters, Export and Clear filters.
		await userEvent.click(filter);
		const sheet = page.getByRole("dialog");
		for (const label of ["Person", "Action", "Collection", "Date"]) {
			await expect.element(sheet.getByText(label, { exact: true })).toBeVisible();
		}
		await expect.element(sheet.getByRole("button", { name: "Export CSV" })).toBeVisible();
		await expect.element(sheet.getByRole("button", { name: "Clear filters" })).toBeVisible();
		for (const button of [
			sheet.getByRole("button", { name: "Export CSV" }),
			sheet.getByRole("button", { name: "Done" }),
		]) {
			// Polled: the sheet scales in as it opens.
			await expect.poll(() => box(button.element()).height).toBeGreaterThanOrEqual(40);
		}
		await userEvent.click(sheet.getByRole("button", { name: "Done" }));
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
