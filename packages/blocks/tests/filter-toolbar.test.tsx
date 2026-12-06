import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BlockRenderer } from "../src/renderer.js";
import type { Block, BlockInteraction, FormBlock } from "../src/types.js";
import { validateBlocks } from "../src/validation.js";

vi.mock("@cloudflare/kumo", () => {
	const Select = ({ label, defaultValue, onValueChange, items }: any) => (
		<label>
			{label}
			<select
				aria-label={label}
				defaultValue={defaultValue}
				onChange={(e) => onValueChange(e.target.value)}
			>
				{items.map((item: { value: string; label: string }) => (
					<option key={item.value} value={item.value}>
						{item.label}
					</option>
				))}
			</select>
		</label>
	);
	Select.Option = () => null;
	const Popover = ({ children }: any) => <div>{children}</div>;
	Popover.Trigger = ({ children, render: trigger }: any) =>
		React.cloneElement(trigger, {}, children);
	Popover.Content = ({ children }: any) => <div>{children}</div>;
	Popover.Title = ({ children }: any) => <div>{children}</div>;
	Popover.Close = ({ children }: any) => <button type="button">{children}</button>;
	return {
		Button: ({ children, onClick, type, icon: _icon, ...rest }: any) => (
			<button type={type || "button"} onClick={onClick} {...rest}>
				{children}
			</button>
		),
		Input: ({ label, defaultValue, onChange, placeholder }: any) => (
			<label>
				{label}
				<input
					aria-label={label}
					defaultValue={defaultValue}
					placeholder={placeholder}
					onChange={onChange}
				/>
			</label>
		),
		InputArea: () => null,
		Select,
		Field: ({ label, children }: any) => (
			<div>
				<span>{label}</span>
				{children}
			</div>
		),
		Popover,
		DatePicker: () => null,
		Badge: ({ children }: any) => <span>{children}</span>,
	};
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function filters(overrides: Partial<FormBlock> = {}, who = ""): FormBlock {
	return {
		type: "form",
		block_id: "filters",
		layout: "inline",
		auto_submit: true,
		clearable: true,
		submit: { label: "Filter changes", action_id: "filter" },
		fields: [
			{ type: "text_input", action_id: "q", label: "Search", initial_value: "" },
			{
				type: "select",
				action_id: "who",
				label: "Person",
				options: [
					{ label: "Anyone", value: "" },
					{ label: "Priya", value: "u1" },
				],
				initial_value: who,
			},
			{ type: "date_range", action_id: "when", label: "Date" },
		],
		...overrides,
	};
}

function renderForm(block: FormBlock) {
	const onAction = vi.fn<(interaction: BlockInteraction) => void>();
	render(<BlockRenderer blocks={[block]} onAction={onAction} />);
	return onAction;
}

describe("auto-applying filter forms", () => {
	it("has no submit button and sends a select change at once", async () => {
		vi.useFakeTimers();
		const onAction = renderForm(filters());
		expect(screen.queryByRole("button", { name: "Filter changes" })).toBeNull();
		fireEvent.change(screen.getByLabelText("Person"), { target: { value: "u1" } });
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(onAction).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "form_submit",
				action_id: "filter",
				values: expect.objectContaining({ who: "u1" }),
			}),
		);
	});

	it("waits for typing to pause before sending the search", async () => {
		vi.useFakeTimers();
		const onAction = renderForm(filters());
		fireEvent.change(screen.getByLabelText("Search"), { target: { value: "ann" } });
		await act(() => vi.advanceTimersByTimeAsync(200));
		expect(onAction).not.toHaveBeenCalled();
		fireEvent.change(screen.getByLabelText("Search"), { target: { value: "annual" } });
		await act(() => vi.advanceTimersByTimeAsync(400));
		expect(onAction).toHaveBeenCalledTimes(1);
		expect(onAction.mock.calls[0]![0]).toMatchObject({ values: { q: "annual" } });
	});

	it("keeps the submit button for forms that don't auto-apply", () => {
		renderForm(filters({ auto_submit: false }));
		expect(screen.getByRole("button", { name: "Filter changes" })).toBeTruthy();
	});
});

describe("Clear filters", () => {
	it("shows only while a filter is set", () => {
		renderForm(filters());
		expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
		cleanup();
		renderForm(filters({}, "u1"));
		expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
	});

	it("empties every field and submits", () => {
		const onAction = renderForm(filters({}, "u1"));
		fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
		expect(onAction).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "form_submit",
				values: { q: "", who: "", when: { from: "", to: "" } },
			}),
		);
		expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
	});
});

describe("selects with an empty-valued option", () => {
	it('show it as a chosen value and send "" for it', async () => {
		vi.useFakeTimers();
		const onAction = renderForm(filters({}, "u1"));
		const select = screen.getByLabelText("Person") as HTMLSelectElement;
		// The control never holds "", which Base UI would draw as a dim placeholder.
		expect(Array.from(select.options, (o) => o.value)).not.toContain("");
		fireEvent.change(select, { target: { value: select.options[0]!.value } });
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(onAction.mock.calls.at(-1)![0]).toMatchObject({ values: { who: "" } });
	});
});

describe("date range control", () => {
	it("names its range, or the placeholder while it has none", () => {
		renderForm(
			filters({
				fields: [{ type: "date_range", action_id: "when", label: "Date", placeholder: "Any date" }],
			}),
		);
		expect(screen.getByRole("button", { name: "Date: Any date" })).toBeTruthy();
	});
});

describe("validation", () => {
	const form = (fields: unknown[], extra: Record<string, unknown> = {}) => [
		{ type: "form", fields, submit: { label: "Go", action_id: "go" }, ...extra },
	];

	it("accepts a date range with open or set ends", () => {
		expect(
			validateBlocks(
				form([
					{ type: "date_range", action_id: "a", label: "A" },
					{
						type: "date_range",
						action_id: "b",
						label: "B",
						initial_value: { from: "2026-12-01", to: "" },
					},
				]),
			),
		).toEqual({ valid: true, errors: [] });
	});

	it("rejects a date range end that isn't a day", () => {
		const result = validateBlocks(
			form([
				{ type: "date_range", action_id: "a", label: "A", initial_value: { from: "1/12/2026" } },
			]),
		);
		expect(result.valid).toBe(false);
		expect(result.errors[0]!.path).toBe("blocks[0].fields[0].initial_value.from");
	});

	it("checks auto_submit and clearable are booleans", () => {
		const result = validateBlocks(form([], { auto_submit: "yes", clearable: 1 }));
		expect(result.errors.map((e) => e.path)).toEqual([
			"blocks[0].auto_submit",
			"blocks[0].clearable",
		]);
	});

	it("checks a header's accessory like any element", () => {
		const ok: Block[] = [
			{
				type: "header",
				text: "Audit History",
				accessory: {
					type: "link",
					label: "All companies",
					target: { kind: "admin", path: "/organizations/audit" },
				},
			},
		];
		expect(validateBlocks(ok).valid).toBe(true);
		expect(validateBlocks([{ type: "header", text: "X", accessory: { type: "nope" } }]).valid).toBe(
			false,
		);
	});
});
