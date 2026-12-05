import * as React from "react";
import { describe, expect, it } from "vitest";

import "../../dist/styles.css";
import { JsonShapeField } from "../../src/components/JsonShapeField";
import type { JsonShape } from "../../src/lib/json-shape";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render";

const longWord = "Supercalifragilisticexpialidocious".repeat(4);
const longKey = `${"truck-class-with-a-long-name-".repeat(3)}55T`;

/** A price table and figures table as Tresa's calculator keeps them, and labels with long words. */
const shape: JsonShape = {
	type: "object",
	fields: [
		{
			key: "icePriceLakh",
			type: "map",
			label: "New diesel truck price, ₹ lakh",
			keyLabel: "Truck class",
			values: { type: "number", label: "Price" },
		},
		{
			key: "dieselKmpl",
			type: "map",
			label: "Diesel mileage, km per litre",
			keyLabel: "Truck class",
			values: { type: "list", label: "Mileage by load", items: { type: "number" } },
		},
		{ key: "guests", type: "number", label: "Guests" },
	],
};

const value = {
	icePriceLakh: { "12T": 25, [longKey]: 65 },
	dieselKmpl: { "12T": [6, 4.1, 2.7], [longKey]: [1.8, 1.3, 0.8] },
	guests: { note: longWord, list: [longWord] },
	contactEmail: `${longWord}@example.com`,
};

describe("JSON form layout", () => {
	it.each(
		MAIN_COLUMN_WIDTHS.flatMap((width) =>
			(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
		),
	)(
		"keeps maps, values drawn as stored and other values inside the column at %ipx (%s)",
		async (width, dir) => {
			const screen = await render(
				<div data-testid="column" dir={dir} style={{ width }}>
					<JsonShapeField
						id="field-model"
						label="Retrofit calculator figures"
						shape={shape}
						value={value}
						onChange={() => {}}
					/>
				</div>,
			);
			const column = screen.getByTestId("column").element();
			for (let pass = 0; pass < 6; pass++) {
				for (const button of column.querySelectorAll<HTMLElement>('[aria-expanded="false"]')) {
					button.click();
				}
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
			await expect.element(screen.getByLabelText("Price").first()).toBeVisible();
			await expect.element(screen.getByLabelText("Note")).toBeVisible();
			await expect.element(screen.getByLabelText("Contact email")).toBeVisible();
			expect(layoutOverflow(column)).toEqual(FITS);
		},
	);

	it.each(
		[480, 520, 600, 720].flatMap((width) =>
			(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
		),
	)(
		"keeps a map entry's key and value apart when they sit side by side at %ipx (%s)",
		async (width, dir) => {
			const screen = await render(
				<div data-testid="column" dir={dir} style={{ width }}>
					<JsonShapeField
						id="field-model"
						label="Retrofit calculator figures"
						shape={shape}
						value={value}
						onChange={() => {}}
					/>
				</div>,
			);
			const column = screen.getByTestId("column").element();
			for (let pass = 0; pass < 4; pass++) {
				for (const button of column.querySelectorAll<HTMLElement>('[aria-expanded="false"]'))
					button.click();
				await new Promise((resolve) => setTimeout(resolve, 0));
			}
			await expect.element(screen.getByLabelText("Price").first()).toBeVisible();
			for (const index of [0, 1]) {
				const key = column.querySelector<HTMLElement>(
					`[id="field-model.icePriceLakh.${index}.key"]`,
				)!;
				const price = column.querySelector<HTMLElement>(
					`[id="field-model.icePriceLakh.${index}.value"]`,
				)!;
				const a = key.getBoundingClientRect();
				const b = price.getBoundingClientRect();
				const apart =
					a.bottom <= b.top + 1 ||
					b.bottom <= a.top + 1 ||
					a.right <= b.left + 1 ||
					b.right <= a.left + 1;
				expect(apart, `entry ${index}: key ${a.left}-${a.right}, price ${b.left}-${b.right}`).toBe(
					true,
				);
			}
			expect(layoutOverflow(column)).toEqual(FITS);
		},
	);
});
