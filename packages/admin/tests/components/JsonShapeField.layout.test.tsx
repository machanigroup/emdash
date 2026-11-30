import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../dist/styles.css";
import { JsonShapeField } from "../../src/components/JsonShapeField";
import type { JsonShape, JsonShapeMember } from "../../src/lib/json-shape";
import { render } from "../utils/render.tsx";

const longUrl = `https://example.com/${"very-long-path-segment-".repeat(12)}end`;
const longWord = "Supercalifragilisticexpialidocious".repeat(6);
const wideImage = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400"><rect width="1600" height="400" fill="teal"/></svg>',
)}`;

/** A shape the size of a real site's page content: many sections, some nested several levels deep. */
function largeShape(): JsonShape {
	const section = (index: number): JsonShapeMember => ({
		key: `section${index}`,
		type: "object",
		label: `Section ${index}`,
		fields: [
			{ key: "heading", type: "text", label: `Section ${index} heading` },
			{ key: "body", type: "text", multiline: true, label: `Section ${index} body` },
			{ key: "image", type: "image", format: "url", label: `Section ${index} image` },
			{ key: "button", type: "link", label: `Section ${index} button` },
			{
				key: "details",
				type: "object",
				label: `Section ${index} details`,
				fields: [
					{ key: "caption", type: "text", label: `Section ${index} caption` },
					{
						key: "rows",
						type: "list",
						label: `Section ${index} rows`,
						items: {
							type: "object",
							fields: [
								{ key: "name", type: "text", label: "Row name" },
								{ key: "href", type: "link", label: "Row link" },
								{
									key: "meta",
									type: "object",
									label: "Row meta",
									fields: [{ key: "note", type: "text", label: "Row note" }],
								},
							],
						},
					},
				],
			},
		],
	});
	return {
		type: "object",
		fields: [
			...Array.from({ length: 20 }, (_, index) => section(index + 1)),
			{ key: "pageTitle", type: "text", label: "Page title" },
			{ key: "daysPerYear", type: "number", label: "Operating days per year" },
		],
	};
}

function filled(index: number) {
	return {
		heading: `Heading ${index} ${longWord}`,
		body: `${longWord} ${longUrl}`,
		image: wideImage,
		button: { href: longUrl, label: longWord },
		details: {
			caption: longWord,
			rows: Array.from({ length: 5 }, (_, row) => ({
				name: `Row ${row + 1} ${longWord}`,
				href: longUrl,
				meta: { note: longUrl },
			})),
		},
	};
}

function largeValue() {
	return { section2: filled(2), section5: filled(5), section9: filled(9), legacy: { keep: true } };
}

function fullValue() {
	const value: Record<string, unknown> = { pageTitle: longWord, daysPerYear: 300 };
	for (let index = 1; index <= 20; index++) value[`section${index}`] = filled(index);
	return value;
}

function Large({
	initial = largeValue,
	onChange = () => {},
}: {
	initial?: () => unknown;
	onChange?: (value: unknown) => void;
}) {
	const [value, setValue] = React.useState<unknown>(initial);
	return (
		<form noValidate={false} onSubmit={(event) => event.preventDefault()}>
			<JsonShapeField
				id="field-content"
				label="Content"
				shape={largeShape()}
				value={value}
				onChange={(next) => {
					setValue(next);
					onChange(next);
				}}
			/>
			<button type="submit">Save</button>
		</form>
	);
}

async function expandEverything(root: HTMLElement) {
	for (let pass = 0; pass < 10; pass++) {
		const closed = [...root.querySelectorAll<HTMLElement>('[aria-expanded="false"]')];
		if (closed.length === 0) return;
		for (const button of closed) button.click();
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
}

function trigger(screen: Awaited<ReturnType<typeof render>>, name: string) {
	return screen.getByRole("button", { name, exact: true });
}

describe("JsonShapeField with a large shape", () => {
	afterEach(async () => {
		await page.viewport(1280, 800);
	});

	for (const width of [360, 1280]) {
		it(`fits the editor column at ${width}px with every block open`, async () => {
			await page.viewport(width, 800);
			const screen = await render(<Large initial={fullValue} />);
			await expect.element(screen.getByRole("group", { name: "Content" })).toBeVisible();
			const root = document.getElementById("field-content")!;
			await expandEverything(root);
			await expect.element(screen.getByLabelText("Row note").first()).toBeVisible();

			expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
			const { right } = root.getBoundingClientRect();
			const spilling = [...root.querySelectorAll("*")].filter(
				(element) => element.getBoundingClientRect().right > right + 1,
			);
			expect(spilling).toEqual([]);
		});
	}

	it("shows the sections the entry uses and offers the rest under Other fields", async () => {
		const screen = await render(<Large />);
		await expect.element(trigger(screen, "Section 2")).toHaveAttribute("aria-expanded", "true");
		await expect.element(trigger(screen, "Section 5")).toHaveAttribute("aria-expanded", "false");
		expect(document.getElementById("field-content.section1-block")).toBeNull();
		const others = screen.getByRole("group", { name: "Other fields" });
		await expect
			.element(others.getByRole("button", { name: "Add Section 1", exact: true }))
			.toBeVisible();
		await expect.element(others.getByRole("button", { name: "Add Page title" })).toBeVisible();
		await expect
			.element(others.getByRole("button", { name: "Add Section 2", exact: true }))
			.not.toBeInTheDocument();

		await others.getByRole("button", { name: "Add Section 1", exact: true }).click();
		await expect.element(trigger(screen, "Section 1")).toHaveAttribute("aria-expanded", "true");
		await expect.element(trigger(screen, "Section 1")).toHaveFocus();
		await expect
			.element(others.getByRole("button", { name: "Add Section 1", exact: true }))
			.not.toBeInTheDocument();
	});

	it("collapses nested objects with many fields and long lists, and toggles from the keyboard", async () => {
		const screen = await render(<Large />);
		const details = trigger(screen, "Section 2 details");
		await expect.element(details).toHaveAttribute("aria-expanded", "true");
		await expect.element(screen.getByLabelText("Section 2 heading")).toBeVisible();
		const row = screen
			.getByRole("group", { name: /^Section 2 rows/ })
			.getByRole("button", { name: /^Item 1/ });
		await expect.element(row).toHaveAttribute("aria-expanded", "false");
		await expect.element(screen.getByLabelText("Row name").first()).not.toBeVisible();

		(row.element() as HTMLElement).focus();
		await userEvent.keyboard("{Enter}");
		await expect.element(row).toHaveAttribute("aria-expanded", "true");
		await expect.element(screen.getByLabelText("Row name").first()).toBeVisible();

		await trigger(screen, "Section 2").click();
		await expect.element(trigger(screen, "Section 2")).toHaveAttribute("aria-expanded", "false");
		await expect.element(screen.getByLabelText("Section 2 heading")).not.toBeVisible();
	});

	it("finds a field by label and opens the blocks around it", async () => {
		const screen = await render(<Large />);
		await screen.getByRole("searchbox", { name: "Find a field" }).fill("section 5 caption");
		await expect.element(trigger(screen, "Section 2")).not.toBeInTheDocument();
		await expect.element(trigger(screen, "Section 5")).toHaveAttribute("aria-expanded", "true");
		await expect.element(screen.getByLabelText("Section 5 caption")).toBeVisible();
		await screen.getByRole("searchbox", { name: "Find a field" }).fill("no such field");
		await expect.element(screen.getByText("No fields match", { exact: false })).toBeVisible();
	});

	it("opens the collapsed blocks around a control the browser's check flags", async () => {
		const shape: JsonShape = {
			type: "object",
			fields: [
				{ key: "intro", type: "text", label: "Intro" },
				{
					key: "hero",
					type: "object",
					label: "Hero",
					fields: [
						{ key: "a", type: "text", label: "A" },
						{ key: "b", type: "text", label: "B" },
						{ key: "c", type: "text", label: "C" },
						{ key: "d", type: "text", label: "D" },
						{
							key: "inner",
							type: "object",
							label: "Inner",
							fields: [
								...["e", "f", "g", "h"].map((key) => ({ key, type: "text" as const })),
								{ key: "tagline", type: "text", label: "Tagline", required: true },
							],
						},
					],
				},
			],
		};
		const screen = await render(
			<form onSubmit={(event) => event.preventDefault()}>
				<JsonShapeField id="f" label="Content" shape={shape} value={{}} onChange={() => {}} />
				<button type="submit">Save</button>
			</form>,
		);
		await expect.element(trigger(screen, "Hero")).toHaveAttribute("aria-expanded", "false");
		await screen.getByRole("button", { name: "Save" }).click();
		await expect.element(trigger(screen, "Hero")).toHaveAttribute("aria-expanded", "true");
		await expect.element(trigger(screen, "Inner")).toHaveAttribute("aria-expanded", "true");
		await expect.element(screen.getByLabelText("Tagline")).toHaveFocus();
	});

	it("edits a field inside a collapsed block and keeps everything else", async () => {
		const onChange = vi.fn();
		const screen = await render(<Large onChange={onChange} />);
		await trigger(screen, "Section 9").click();
		await screen.getByLabelText("Section 9 heading").fill("New heading");
		const expected = largeValue();
		expected.section9.heading = "New heading";
		expect(onChange).toHaveBeenLastCalledWith(expected);
	});
});
