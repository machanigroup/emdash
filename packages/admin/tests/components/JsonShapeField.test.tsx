import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import { JsonShapeField } from "../../src/components/JsonShapeField";
import type { JsonShape } from "../../src/lib/json-shape";
import { render } from "../utils/render.tsx";

const shape: JsonShape = {
	type: "object",
	fields: [
		{ key: "headline", type: "text", label: "Headline" },
		{ key: "showBanner", type: "boolean", label: "Show banner" },
		{ key: "guests", type: "number", integer: true, label: "Guests" },
		{ key: "cta", type: "link", label: "Call to action" },
		{
			key: "faqs",
			type: "list",
			label: "FAQs",
			items: {
				type: "object",
				fields: [
					{ key: "question", type: "text", label: "Question" },
					{ key: "answer", type: "text", multiline: true, label: "Answer" },
				],
			},
		},
	],
};

function Controlled({
	initial,
	onChange,
}: {
	initial: unknown;
	onChange: (value: unknown) => void;
}) {
	const [value, setValue] = React.useState(initial);
	return (
		<JsonShapeField
			id="field-content"
			label="Content"
			shape={shape}
			value={value}
			onChange={(next) => {
				setValue(next);
				onChange(next);
			}}
		/>
	);
}

describe("JsonShapeField", () => {
	it("edits a declared key and keeps keys the shape does not declare", async () => {
		const onChange = vi.fn();
		const screen = await render(
			<Controlled initial={{ headline: "Old", legacy: { keep: [1] } }} onChange={onChange} />,
		);
		await expect.element(screen.getByLabelText("Headline")).toHaveValue("Old");
		await screen.getByLabelText("Headline").fill("New");
		expect(onChange).toHaveBeenLastCalledWith({ headline: "New", legacy: { keep: [1] } });
	});

	it("draws keys the shape doesn't declare under Other values, closed, and edits them", async () => {
		const onChange = vi.fn();
		const screen = await render(
			<Controlled initial={{ headline: "Hi", email: "hello@example.com" }} onChange={onChange} />,
		);
		const other = screen.getByRole("button", { name: /^Other values/ });
		await expect.element(other).toHaveAttribute("aria-expanded", "false");
		await other.click();
		await screen.getByLabelText("Email").fill("team@example.com");
		expect(onChange).toHaveBeenLastCalledWith({ headline: "Hi", email: "team@example.com" });
	});

	it("writes typed values for switches and numbers", async () => {
		const onChange = vi.fn();
		const screen = await render(<Controlled initial={{}} onChange={onChange} />);
		await screen.getByRole("switch", { name: "Show banner" }).click();
		await screen.getByLabelText("Guests").fill("4");
		expect(onChange).toHaveBeenLastCalledWith({ showBanner: true, guests: 4 });
	});

	it("adds, reorders and removes list items", async () => {
		const onChange = vi.fn();
		const screen = await render(
			<Controlled
				initial={{ faqs: [{ question: "First?", answer: "A", note: "kept" }] }}
				onChange={onChange}
			/>,
		);
		await screen.getByRole("button", { name: "Add item" }).click();
		expect(onChange).toHaveBeenLastCalledWith({
			faqs: [{ question: "First?", answer: "A", note: "kept" }, {}],
		});

		await screen.getByLabelText("Question").nth(1).fill("Second?");
		await screen.getByRole("button", { name: "Move item 2 up" }).click();
		expect(onChange).toHaveBeenLastCalledWith({
			faqs: [{ question: "Second?" }, { question: "First?", answer: "A", note: "kept" }],
		});
		await expect.element(screen.getByLabelText("Question").first()).toHaveValue("Second?");

		await screen.getByRole("button", { name: "Remove item 1" }).click();
		expect(onChange).toHaveBeenLastCalledWith({
			faqs: [{ question: "First?", answer: "A", note: "kept" }],
		});
	});

	it("keeps a bare URL link a string until it gets link text", async () => {
		const onChange = vi.fn();
		const screen = await render(<Controlled initial={{ cta: "/old" }} onChange={onChange} />);
		await screen.getByLabelText("URL").fill("/contact");
		expect(onChange).toHaveBeenLastCalledWith({ cta: "/contact" });
		await screen.getByLabelText("Link text").fill("Contact us");
		expect(onChange).toHaveBeenLastCalledWith({ cta: { href: "/contact", label: "Contact us" } });
	});

	it("draws a value that does not match its shape as stored, never as JSON", async () => {
		const onChange = vi.fn();
		const screen = await render(
			<Controlled
				initial={{ faqs: { question: "Old?", answer: "Kept" }, guests: "four" }}
				onChange={onChange}
			/>,
		);
		await expect.element(screen.getByLabelText("Question")).toHaveValue("Old?");
		await expect.element(screen.getByLabelText("Guests")).toHaveValue("four");
		await expect
			.element(
				screen.getByText("doesn’t match the structure defined for it", { exact: false }).first(),
			)
			.toBeVisible();
		expect(document.querySelector(".font-mono")).toBeNull();
		await screen.getByLabelText("Question").fill("New?");
		expect(onChange).toHaveBeenLastCalledWith({
			faqs: { question: "New?", answer: "Kept" },
			guests: "four",
		});
	});

	describe("map", () => {
		const prices: JsonShape = {
			type: "object",
			fields: [
				{
					key: "price",
					type: "map",
					label: "New truck price",
					keyLabel: "Truck class",
					values: { type: "number", label: "Price (lakh)" },
				},
			],
		};

		function Prices({
			initial,
			onChange,
		}: {
			initial: unknown;
			onChange: (value: unknown) => void;
		}) {
			const [value, setValue] = React.useState(initial);
			return (
				<JsonShapeField
					id="field-model"
					label="Model"
					shape={prices}
					value={value}
					onChange={(next) => {
						setValue(next);
						onChange(next);
					}}
				/>
			);
		}

		it("edits values under keys that are data, and keeps their order", async () => {
			const onChange = vi.fn();
			const screen = await render(
				<Prices initial={{ price: { "12T": 25, "18T": 32 } }} onChange={onChange} />,
			);
			const values = screen.getByLabelText("Price (lakh)");
			await expect.element(values.first()).toHaveValue(25);
			await values.nth(1).fill("33");
			expect(onChange).toHaveBeenLastCalledWith({ price: { "12T": 25, "18T": 33 } });
		});

		it("adds an entry, refuses a key already used, renames and removes", async () => {
			const onChange = vi.fn();
			const screen = await render(
				<Prices initial={{ price: { "12T": 25 } }} onChange={onChange} />,
			);
			const newKey = screen.getByLabelText("New Truck class");
			await newKey.fill("12T");
			await expect.element(screen.getByText("12T is already in the list")).toBeVisible();
			await expect.element(screen.getByRole("button", { name: "Add entry" })).toBeDisabled();
			await newKey.fill("55T");
			await screen.getByRole("button", { name: "Add entry" }).click();
			expect(onChange).toHaveBeenLastCalledWith({ price: { "12T": 25, "55T": null } });

			const firstKey = screen.getByLabelText("Truck class", { exact: true }).first();
			await firstKey.fill("10T");
			(firstKey.element() as HTMLInputElement).blur();
			expect(onChange).toHaveBeenLastCalledWith({ price: { "10T": 25, "55T": null } });

			await screen.getByRole("button", { name: "Remove 55T" }).click();
			expect(onChange).toHaveBeenLastCalledWith({ price: { "10T": 25 } });
		});

		it("puts a renamed key back when it is empty or already used", async () => {
			const onChange = vi.fn();
			const screen = await render(
				<Prices initial={{ price: { "12T": 25, "18T": 32 } }} onChange={onChange} />,
			);
			const second = screen.getByLabelText("Truck class", { exact: true }).nth(1);
			await second.fill("12T");
			await expect.element(screen.getByText("12T is already in the list")).toBeVisible();
			(second.element() as HTMLInputElement).blur();
			await expect.element(second).toHaveValue("18T");
			expect(onChange).not.toHaveBeenCalled();
		});
	});
});
