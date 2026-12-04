import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { PagedDataTable, type PagedColumn } from "../../src/components/PagedDataTable";
import { render } from "../utils/render";

interface Row {
	id: string;
	name: string;
}

const rows: Row[] = Array.from({ length: 50 }, (_, index) => ({
	id: `r${index}`,
	name: `Row ${index + 1}`,
}));
const columns: PagedColumn<Row>[] = [{ key: "name", label: "Name", render: (row) => row.name }];
const pagination = { pageSize: 50, onPageSizeChange: () => {}, onNext: () => {} };

afterEach(() => localStorage.clear());

async function renderUnder(heading: number, fill: boolean) {
	const screen = await render(
		<div style={{ width: 900 }}>
			<div style={{ height: heading }} />
			<PagedDataTable
				label="Rows"
				columns={columns}
				rows={rows}
				rowKey={(row) => row.id}
				pagination={pagination}
				fill={fill}
			/>
		</div>,
	);
	return screen.getByRole("region", { name: "Rows" }).element();
}

describe("PagedDataTable fill", () => {
	it.each([
		[1280, 800, 200],
		[1280, 800, 300],
		[1920, 1080, 300],
	])("ends at the bottom of a %ix%i screen under %ipx of page", async (width, height, heading) => {
		await page.viewport(width, height);
		const table = await renderUnder(heading, true);
		await expect
			.poll(() => Math.round(table.getBoundingClientRect().bottom))
			.toBeLessThanOrEqual(height);
		expect(table.getBoundingClientRect().bottom).toBeGreaterThan(height - 40);
	});

	it("shows more rows on a taller screen", async () => {
		await page.viewport(1280, 800);
		const short = (await renderUnder(200, true)).getBoundingClientRect().height;
		await page.viewport(1280, 1200);
		const table = document.querySelector("section[aria-label=Rows]")!;
		await expect.poll(() => table.getBoundingClientRect().height).toBeGreaterThan(short + 300);
	});

	it("keeps room for rows when little of the screen is left", async () => {
		await page.viewport(1280, 600);
		const table = await renderUnder(500, true);
		await expect.poll(() => table.getBoundingClientRect().height).toBeGreaterThanOrEqual(352);
	});

	it("leaves a table without fill at its own height", async () => {
		await page.viewport(1280, 1200);
		const table = await renderUnder(100, false);
		expect(table.getBoundingClientRect().height).toBeLessThan(700);
	});
});
