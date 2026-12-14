import { BlockRenderer, type Block, type BlockInteraction } from "@emdash-cms/blocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../dist/styles.css";
import { BlockKitTable } from "../../src/components/BlockKitTable";
import { PagedDataTable, type PagedColumn } from "../../src/components/PagedDataTable";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render";

interface Entry {
	id: string;
	when: string;
	who: string;
	entry: string;
	collection: string;
}

const longTitle =
	"Announcing the opening of our new flagship residential development in the heart of the city";

const entries: Entry[] = Array.from({ length: 50 }, (_, index) => ({
	id: `e${index}`,
	when: `4 Dec, 10:${String(index).padStart(2, "0")}`,
	who: "Priya Venkataramana Subramanian",
	entry: `${longTitle} ${index}`,
	collection: "announcements_and_press_releases",
}));

const columns: PagedColumn<Entry>[] = [
	{ key: "entry", label: "Entry", render: (row) => row.entry },
	{ key: "who", label: "Who", render: (row) => row.who, hideable: true },
	{ key: "collection", label: "Collection", render: (row) => row.collection, hideable: true },
	{ key: "when", label: "When", render: (row) => row.when, width: "8rem" },
];

afterEach(() => {
	localStorage.clear();
	document.documentElement.dir = "ltr";
});

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

describe("PagedDataTable", () => {
	it("cuts an English value off at its own end in a right-to-left table", async () => {
		await page.viewport(1280, 800);
		const screen = await render(
			<div dir="rtl" style={{ width: 972 }}>
				<PagedDataTable
					label="Audit history"
					columns={columns}
					rows={entries.slice(0, 1)}
					rowKey={(row) => row.id}
					pagination={{ pageSize: 50, onPageSizeChange: () => {} }}
				/>
			</div>,
		);
		const cell = screen.getByRole("cell", { name: `${longTitle} 0` });
		await expect.element(cell).toBeVisible();
		const value = cell.element().querySelector("bdi")!;
		const style = getComputedStyle(value);
		expect(style.direction).toBe("ltr");
		expect(style.textOverflow).toBe("ellipsis");
		expect(value.scrollWidth).toBeGreaterThan(value.clientWidth);
		// The value starts at the cell's start edge (the right in a right-to-left table).
		expect(style.textAlign).toBe("right");
	});

	it.each(cases)("fits 50 rows in one screen at %ipx (%s)", async (width, dir) => {
		await page.viewport(1280, 800);
		const screen = await render(
			<div data-testid="column" dir={dir} style={{ width }}>
				<PagedDataTable
					label="Audit history"
					columns={columns}
					rows={entries}
					rowKey={(row) => row.id}
					onRowOpen={() => {}}
					pagination={{
						pageSize: 50,
						onPageSizeChange: () => {},
						onNext: () => {},
						onLast: () => {},
						summary: "1–50 of 1,203",
					}}
				/>
			</div>,
		);
		await expect.element(screen.getByText("Showing 1–50 of 1,203")).toBeVisible();
		const column = screen.getByTestId("column").element();
		expect(layoutOverflow(column)).toEqual(FITS);
		expect(column.getBoundingClientRect().height).toBeLessThanOrEqual(800);
	});

	it("keeps the same height while loading, empty and full", async () => {
		const heights: number[] = [];
		for (const props of [{ rows: [], loading: true }, { rows: [] }, { rows: entries }]) {
			const screen = await render(
				<div data-testid="column" style={{ width: 972 }}>
					<PagedDataTable
						label="Audit history"
						columns={columns}
						rowKey={(row) => row.id}
						empty="No changes match these filters"
						pagination={{ pageSize: 50, onPageSizeChange: () => {} }}
						{...props}
					/>
				</div>,
			);
			heights.push(screen.getByTestId("column").element().getBoundingClientRect().height);
			await screen.unmount();
		}
		expect(new Set(heights).size).toBe(1);
	});

	it("lays rows out like the admin's other lists and lets the user hide columns", async () => {
		const screen = await render(
			<div style={{ width: 972 }}>
				<PagedDataTable
					label="Audit history"
					columns={columns}
					rows={entries.slice(0, 3)}
					rowKey={(row) => row.id}
					preferencesKey="test"
				/>
			</div>,
		);
		const cell = screen.getByRole("cell", { name: `${longTitle} 0` }).element();
		const style = getComputedStyle(cell);
		expect(style.whiteSpace).toBe("nowrap");
		expect(style.fontSize).toBe("14px");
		expect(style.paddingInlineStart).toBe("16px");
		expect(cell.getBoundingClientRect().height).toBeGreaterThanOrEqual(48);
		expect(screen.getByRole("button", { name: /table view|roomy|compact/i }).query()).toBeNull();

		await userEvent.click(screen.getByRole("button", { name: "Columns" }));
		await userEvent.click(page.getByRole("menuitemcheckbox", { name: "Collection" }));
		await userEvent.keyboard("{Escape}");
		await expect
			.element(screen.getByRole("columnheader", { name: "Collection" }))
			.not.toBeInTheDocument();
		expect(JSON.parse(localStorage.getItem("emdash:table:test")!)).toMatchObject({
			hidden: ["collection"],
		});
	});

	it("shows where the page is and the page size as the admin's list footer does", async () => {
		const screen = await render(
			<div style={{ width: 972 }}>
				<PagedDataTable
					label="Audit history"
					columns={columns}
					rows={entries.slice(0, 3)}
					rowKey={(row) => row.id}
					pagination={{ pageSize: 50, onPageSizeChange: () => {}, summary: "1–3 of 3" }}
				/>
			</div>,
		);
		await expect.element(screen.getByRole("status")).toHaveTextContent("Showing 1–3 of 3");
		await expect.element(screen.getByText("Per page")).toBeVisible();
		await expect
			.element(screen.getByRole("combobox", { name: "Page size" }))
			.toHaveTextContent("50");
	});
});

describe("Block Kit tables with pages", () => {
	const table: Block = {
		type: "table",
		block_id: "history",
		label: "Audit history",
		page_action_id: "page",
		row_action_id: "open",
		columns: [
			{ key: "entry", label: "Entry" },
			{ key: "action", label: "Action", format: "badge" },
		],
		rows: [{ id: "a1", entry: "Annual report", action: "publish" }],
		pagination: { page_size: 25, first: "", previous: "c1", next: "c3", summary: "26–50 of 80" },
	};

	it("sends the page and page size the user picks, and opens rows", async () => {
		const onAction = vi.fn<(interaction: BlockInteraction) => void>();
		const screen = await render(
			<div style={{ width: 972 }}>
				<BlockRenderer blocks={[table]} onAction={onAction} overrides={{ table: BlockKitTable }} />
			</div>,
		);
		await userEvent.click(screen.getByRole("button", { name: "Next page" }));
		await userEvent.click(screen.getByRole("button", { name: "First page" }));
		await expect.element(screen.getByRole("button", { name: "Last page" })).toBeDisabled();
		await userEvent.click(screen.getByRole("button", { name: "Annual report" }));
		expect(onAction.mock.calls.map(([interaction]) => interaction)).toEqual([
			{
				type: "block_action",
				action_id: "page",
				block_id: "history",
				value: { cursor: "c3", page_size: 25 },
			},
			{
				type: "block_action",
				action_id: "page",
				block_id: "history",
				value: { cursor: "", page_size: 25 },
			},
			{ type: "block_action", action_id: "open", block_id: "history", value: { id: "a1" } },
		]);
	});

	it.each(cases)("fits filters and actions in the toolbar at %ipx (%s)", async (width, dir) => {
		const withToolbar: Block = {
			...table,
			filters: {
				type: "form",
				fields: [
					{
						type: "select",
						action_id: "who",
						label: "Person",
						options: [{ label: "Anyone", value: "" }],
					},
					{
						type: "select",
						action_id: "action",
						label: "Action",
						options: [{ label: "Any action", value: "" }],
					},
					{ type: "date_input", action_id: "from", label: "From" },
					{ type: "text_input", action_id: "q", label: "Search", initial_value: longTitle },
				],
				submit: { label: "Apply filters", action_id: "filter" },
			},
			actions: [{ type: "button", label: "Export CSV", action_id: "export" }],
		};
		const screen = await render(
			<div data-testid="column" dir={dir} style={{ width }}>
				<BlockRenderer
					blocks={[withToolbar]}
					onAction={() => {}}
					overrides={{ table: BlockKitTable }}
				/>
			</div>,
		);
		const column = screen.getByTestId("column").element();
		if (width < 36 * 16) {
			// A narrow table keeps the search in the toolbar and moves the other filters and Export
			// into the Filter sheet.
			await expect.element(screen.getByRole("button", { name: "Filter" })).toBeVisible();
			expect(layoutOverflow(column)).toEqual(FITS);
			await userEvent.click(screen.getByRole("button", { name: "Filter" }));
			await expect.element(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
			await userEvent.click(page.getByRole("button", { name: "Done" }));
		} else {
			await expect.element(screen.getByRole("button", { name: "Export CSV" })).toBeVisible();
			expect(layoutOverflow(column)).toEqual(FITS);
		}
	});
});
