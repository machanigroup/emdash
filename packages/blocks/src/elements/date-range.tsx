import { Button, DatePicker, Field, Popover, type DateRange } from "@cloudflare/kumo";
import { CalendarBlank } from "@phosphor-icons/react";
import { useCallback, useContext, useEffect, useId, useMemo, useState } from "react";

import { BlockStringsContext } from "../strings.js";
import type { BlockInteraction, DateRangeElement } from "../types.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` day as a local date, so the calendar shows that day in any timezone. */
function toDate(day: string | undefined): Date | undefined {
	if (!day || !DAY.test(day)) return undefined;
	const [year, month, date] = day.split("-").map(Number) as [number, number, number];
	return new Date(year, month - 1, date);
}

const pad = (n: number) => String(n).padStart(2, "0");

function toDay(date: Date | undefined): string {
	if (!date) return "";
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface DateRangeValue {
	from: string;
	to: string;
}

function normalize(value: DateRangeElement["initial_value"]): DateRangeValue {
	return { from: value?.from ?? "", to: value?.to ?? "" };
}

/**
 * One control for a range of days: a button the height of the other fields, labelled like
 * them, that opens a two-month calendar in a popover.
 */
export function DateRangeElementComponent({
	element,
	onAction,
	onChange,
}: {
	element: DateRangeElement;
	onAction: (interaction: BlockInteraction) => void;
	onChange?: (actionId: string, value: unknown) => void;
}) {
	const strings = useContext(BlockStringsContext);
	const id = useId();
	const [value, setValue] = useState(() => normalize(element.initial_value));
	const initialFrom = element.initial_value?.from;
	const initialTo = element.initial_value?.to;

	useEffect(() => {
		setValue({ from: initialFrom ?? "", to: initialTo ?? "" });
	}, [initialFrom, initialTo]);

	const formatter = useMemo(
		() => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }),
		[],
	);
	const from = toDate(value.from);
	const to = toDate(value.to);
	const text = from
		? to
			? formatter.formatRange(from, to)
			: strings.fromDate(formatter.format(from))
		: to
			? strings.untilDate(formatter.format(to))
			: (element.placeholder ?? strings.anyDate);

	const commit = useCallback(
		(next: DateRangeValue) => {
			setValue(next);
			if (onChange) onChange(element.action_id, next);
			else onAction({ type: "block_action", action_id: element.action_id, value: next });
		},
		[onChange, onAction, element.action_id],
	);

	const selected: DateRange | undefined = from ? { from, to } : undefined;

	return (
		<Field label={element.label}>
			<Popover>
				<Popover.Trigger
					render={
						<Button
							id={id}
							variant="secondary"
							icon={<CalendarBlank aria-hidden="true" />}
							aria-label={`${element.label}: ${text}`}
							data-empty={!from && !to ? "" : undefined}
							className="w-full min-w-0 justify-start font-normal data-[empty]:text-kumo-default"
						/>
					}
				>
					<span className="min-w-0 truncate">{text}</span>
				</Popover.Trigger>
				<Popover.Content align="start" className="w-auto px-3 py-2.5">
					<Popover.Title className="text-sm font-medium">{strings.chooseDateRange}</Popover.Title>
					<DatePicker
						mode="range"
						numberOfMonths={2}
						selected={selected}
						defaultMonth={from ?? to}
						onChange={(range: DateRange | undefined) =>
							commit({ from: toDay(range?.from), to: toDay(range?.to) })
						}
						className="mt-1"
					/>
					<div className="mt-1 flex items-center justify-end gap-2 border-t border-kumo-line pt-2">
						{(from || to) && (
							<Button size="sm" variant="ghost" onClick={() => commit({ from: "", to: "" })}>
								{strings.clear}
							</Button>
						)}
						<Popover.Close render={<Button size="sm" variant="secondary" />}>
							{strings.done}
						</Popover.Close>
					</div>
				</Popover.Content>
			</Popover>
		</Field>
	);
}
