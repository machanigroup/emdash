import { Button } from "@cloudflare/kumo";
import { X } from "@phosphor-icons/react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";

import { FormOwnerContext } from "../form-context.js";
import { renderElement } from "../render-element.js";
import { BlockStringsContext } from "../strings.js";
import type { BlockInteraction, FieldCondition, FormBlock, FormField } from "../types.js";

/** What Block Kit gives a host's filter sheet. */
export interface FilterSheetProps {
	/** How many of the fields in the sheet are set. */
	active: number;
	/** Empties every field and sends the form; offered while any is set. */
	onClear?: () => void;
	/** The actions, such as Export, for the sheet's footer. */
	footer?: React.ReactNode;
	/** The fields as the open sheet shows them, one under another. */
	sheet: () => React.ReactNode;
	/** The fields and actions as the row shows them from 36rem. */
	children: React.ReactNode;
}
import { cn } from "../utils.js";

/** How long typing pauses before an `auto_submit` form sends a text field's value. */
const TEXT_DEBOUNCE_MS = 400;

function deepEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return false;
		return a.every((v, i) => deepEqual(v, b[i]));
	}
	return false;
}

function evaluateCondition(condition: FieldCondition, values: Record<string, unknown>): boolean {
	const fieldValue = values[condition.field];
	if ("eq" in condition && condition.eq !== undefined) {
		return deepEqual(fieldValue, condition.eq);
	}
	if ("neq" in condition && condition.neq !== undefined) {
		return !deepEqual(fieldValue, condition.neq);
	}
	return true;
}

function getInitialValues(fields: FormField[]): Record<string, unknown> {
	const values: Record<string, unknown> = {};
	for (const field of fields) {
		if ("initial_value" in field && field.initial_value !== undefined) {
			values[field.action_id] = field.initial_value;
		}
	}
	return values;
}

/** A field's value when nothing is chosen, as Clear filters leaves it. */
function emptyValue(field: FormField): unknown {
	switch (field.type) {
		case "checkbox":
			return [];
		case "toggle":
			return false;
		case "date_range":
			return { from: "", to: "" };
		default:
			return "";
	}
}

function isEmpty(value: unknown): boolean {
	if (value === undefined || value === null || value === "" || value === false) return true;
	if (Array.isArray(value)) return value.length === 0;
	if (typeof value === "object") return Object.values(value).every(isEmpty);
	return false;
}

/**
 * The inline layout's grid. Below 26rem every field takes the full width. From 26rem the fields
 * sit in two columns and from 36rem in four, the first field (usually the search) and the end
 * column over two, so five filters and the end column fill their rows evenly: two rows at 36rem.
 * From 58rem they make one row, the first field widest and the end column (Clear filters and
 * the host's actions, such as Export) last.
 */
function inlineGrid(sheet: boolean) {
	return cn(
		"grid w-full min-w-0 items-end gap-2",
		sheet
			? // The first field and the sheet's button share the row until 36rem.
				"grid-cols-[minmax(0,1fr)_auto] @xl:grid-cols-4"
			: "grid-cols-1 @min-[26rem]:grid-cols-2 @xl:grid-cols-4",
		"@min-[58rem]:[grid-template-columns:var(--emdash-filter-columns)]",
		// Phones get 40px tap targets.
		"@max-xl:[&_button]:min-h-10 @max-xl:[&_input]:min-h-10",
	);
}

export function FormBlockComponent({
	block,
	onAction,
	trailing,
	filterSheet,
}: {
	block: FormBlock;
	onAction: (interaction: BlockInteraction) => void;
	/** Host controls drawn at the end of an inline form's row, such as a table's Export button. */
	trailing?: React.ReactNode;
	/**
	 * The host's filter sheet for narrow tables. Below 36rem it shows the inline form's first field
	 * with a button that opens the other fields, and `footer` (the actions), in a sheet.
	 */
	filterSheet?: React.ComponentType<FilterSheetProps>;
}) {
	const strings = useContext(BlockStringsContext);
	const container = useRef<HTMLDivElement>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const [values, setValues] = useState<Record<string, unknown>>(() =>
		getInitialValues(block.fields),
	);
	/** Bumped by Clear filters, so the uncontrolled fields start again from empty values. */
	const [generation, setGeneration] = useState(0);
	const inline = block.layout === "inline";
	const auto = block.auto_submit === true;

	useEffect(() => () => clearTimeout(timer.current), []);

	const submit = useCallback(
		(next: Record<string, unknown>) => {
			clearTimeout(timer.current);
			onAction({
				type: "form_submit",
				action_id: block.submit.action_id,
				block_id: block.block_id,
				values: next,
			});
		},
		[onAction, block.submit.action_id, block.block_id],
	);

	const typesById = new Map(block.fields.map((field) => [field.action_id, field.type]));

	const handleChange = (actionId: string, value: unknown) => {
		setValues((prev) => {
			const next = { ...prev, [actionId]: value };
			if (auto) {
				clearTimeout(timer.current);
				if (typesById.get(actionId) === "text_input") {
					timer.current = setTimeout(submit, TEXT_DEBOUNCE_MS, next);
				} else {
					// Leave the state update before sending, so a fast response can't race it.
					timer.current = setTimeout(submit, 0, next);
				}
			}
			return next;
		});
	};

	function validate() {
		const controls = container.current?.querySelectorAll<
			HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
		>("input, select, textarea");
		return controls ? [...controls].every((control) => control.reportValidity()) : false;
	}

	function handleClick() {
		if (validate()) submit(values);
	}

	function handleClear() {
		const cleared = Object.fromEntries(
			block.fields.map((field) => [field.action_id, emptyValue(field)]),
		);
		setValues(cleared);
		setGeneration((n) => n + 1);
		submit(cleared);
	}

	function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
		// Leave multiline editing, IME confirmation and combobox selection to the control.
		const input = e.target;
		if (
			e.key !== "Enter" ||
			e.defaultPrevented ||
			e.nativeEvent.isComposing ||
			e.nativeEvent.keyCode === 229 ||
			!(input instanceof HTMLInputElement) ||
			input.getAttribute("role") === "combobox" ||
			!["text", "number", "email", "url", "password", "search", "tel", "date"].includes(input.type)
		)
			return;
		e.preventDefault();
		e.stopPropagation();
		if (validate()) submit(values);
	}

	const visible = block.fields.filter(
		(field) => !field.condition || evaluateCondition(field.condition, values),
	);
	const filtered = visible.some((field) => !isEmpty(values[field.action_id]));
	const clear =
		block.clearable && filtered ? (
			<Button variant="ghost" size="sm" icon={<X aria-hidden="true" />} onClick={handleClear}>
				{strings.clearFilters}
			</Button>
		) : null;
	const submitButton = auto ? null : (
		<Button
			type="button"
			variant={block.submit.style === "primary" ? "primary" : undefined}
			onClick={handleClick}
		>
			{block.submit.label}
		</Button>
	);

	const columns = inline
		? `minmax(13.5rem, 2fr) repeat(${Math.max(visible.length - 1, 0)}, minmax(9rem, 1fr)) auto`
		: undefined;

	// Below 36rem a host sheet keeps the first field (the search) in the row and moves the others,
	// with the actions, into a sheet, so the table shows on a phone's first screen.
	const Sheet = inline && filterSheet && visible.length > 1 ? filterSheet : undefined;
	/** Bumped by a change made in the sheet, so the row's own copy of the fields catches up. */
	const [sheetEdits, setSheetEdits] = useState(0);

	const renderField = (field: FormField, index: number, where: "row" | "sheet") => {
		const synced = generation > 0 || sheetEdits > 0 || where === "sheet";
		const shown =
			synced && "initial_value" in field
				? ({ ...field, initial_value: values[field.action_id] } as FormField)
				: field;
		const onChange =
			where === "sheet"
				? (actionId: string, value: unknown) => {
						handleChange(actionId, value);
						setSheetEdits((n) => n + 1);
					}
				: handleChange;
		return (
			<div
				key={`${field.action_id}:${generation}:${where === "row" ? sheetEdits : "sheet"}`}
				data-emdash-form-field={where === "row" ? field.action_id : undefined}
				className={
					inline && where === "row"
						? cn(
								"min-w-0",
								index === 0 &&
									(Sheet
										? "@xl:col-span-2 @min-[58rem]:col-span-1"
										: "@min-[26rem]:col-span-2 @min-[58rem]:col-span-1"),
							)
						: undefined
				}
			>
				{renderElement(shown, onAction, onChange)}
			</div>
		);
	};

	const end = inline ? (
		<div
			data-emdash-form-end=""
			className={cn(
				"flex min-w-0 items-end gap-2 @min-[26rem]:col-span-2 @min-[58rem]:col-span-1",
				// From 36rem, Clear filters sits on the labels' line above the actions, so it takes
				// no width from the row; below, it shares one full-width row with them.
				"@xl:flex-col @xl:items-end @xl:gap-1",
			)}
		>
			<div className="flex flex-1 items-end justify-end empty:hidden @xl:min-h-5 @xl:flex-none @xl:empty:flex @max-xl:[&>button]:w-full @max-xl:[&>button]:justify-center">
				{clear}
			</div>
			<div className="flex flex-1 items-center justify-end gap-2 @xl:flex-none @max-xl:[&>*]:flex-1 @max-xl:[&_button]:w-full @max-xl:[&_button]:justify-center">
				{submitButton}
				{trailing}
			</div>
		</div>
	) : submitButton || clear ? (
		<div className="flex items-center gap-2">
			{submitButton}
			{clear}
		</div>
	) : null;

	const [first, ...rest] = visible;
	const body = Sheet ? (
		<>
			{renderField(first!, 0, "row")}
			<Sheet
				active={rest.filter((field) => !isEmpty(values[field.action_id])).length}
				onClear={block.clearable ? handleClear : undefined}
				footer={
					submitButton || trailing ? (
						<>
							{submitButton}
							{trailing}
						</>
					) : undefined
				}
				sheet={() => (
					<FormOwnerContext.Provider value="">
						{rest.map((field, index) => renderField(field, index + 1, "sheet"))}
					</FormOwnerContext.Provider>
				)}
			>
				{rest.map((field, index) => renderField(field, index + 1, "row"))}
				{end}
			</Sheet>
		</>
	) : (
		<>
			{visible.map((field, index) => renderField(field, index, "row"))}
			{end}
		</>
	);

	return (
		<FormOwnerContext.Provider value="">
			<div
				ref={container}
				role="group"
				aria-label={block.submit.label}
				onKeyDown={handleKeyDown}
				data-emdash-form-layout={inline ? "inline" : "stack"}
				className={inline ? inlineGrid(Boolean(Sheet)) : "flex max-w-2xl flex-col gap-4"}
				style={
					columns ? ({ "--emdash-filter-columns": columns } as React.CSSProperties) : undefined
				}
			>
				{body}
			</div>
		</FormOwnerContext.Provider>
	);
}
