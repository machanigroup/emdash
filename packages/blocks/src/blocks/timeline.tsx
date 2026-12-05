import { Badge, Button, Collapsible } from "@cloudflare/kumo";
import { useState } from "react";

import { renderElement } from "../render-element.js";
import type {
	BlockInteraction,
	LinkTargetResolver,
	TimelineBlock,
	TimelineChange,
	TimelineItem,
} from "../types.js";
import { cn } from "../utils.js";

const BADGE_VARIANTS = {
	default: "secondary",
	success: "success",
	warning: "warning",
	danger: "error",
} as const;

function documentLocale(): string | undefined {
	if (typeof document === "undefined") return undefined;
	return document.documentElement.lang || undefined;
}

function dayKey(date: Date): string {
	return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function capitalize(text: string, locale: string | undefined): string {
	return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** "Today", "Yesterday", or the date, in the page's language and the viewer's timezone. */
function startOfDay(value: Date): number {
	return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

export function formatTimelineDay(date: Date, now: Date, locale = documentLocale()): string {
	const days = Math.round((startOfDay(date) - startOfDay(now)) / 86_400_000);
	if (days === 0 || days === -1) {
		const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
		return capitalize(relative.format(days, "day"), locale);
	}
	return new Intl.DateTimeFormat(locale, {
		weekday: "long",
		day: "numeric",
		month: "long",
		...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
	}).format(date);
}

/** Items grouped by the day they happened, keeping their order. */
export function groupTimelineByDay(
	items: TimelineItem[],
): Array<{ day: Date; items: TimelineItem[] }> {
	const groups: Array<{ key: string; day: Date; items: TimelineItem[] }> = [];
	for (const item of items) {
		const date = new Date(item.timestamp);
		const key = dayKey(date);
		const last = groups.at(-1);
		if (last?.key === key) last.items.push(item);
		else groups.push({ key, day: date, items: [item] });
	}
	return groups.map(({ day, items: dayItems }) => ({ day, items: dayItems }));
}

const WHITESPACE = /\s+/;

function initials(name: string): string {
	const words = name.trim().split(WHITESPACE).filter(Boolean);
	const letters = words.length > 1 ? [words[0], words.at(-1)] : [words[0] ?? ""];
	return letters
		.map((word) => {
			const codePoint = word?.codePointAt(0);
			return codePoint === undefined ? "" : String.fromCodePoint(codePoint);
		})
		.join("")
		.toLocaleUpperCase();
}

function Avatar({ actor }: { actor: TimelineItem["actor"] }) {
	const className =
		"flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-kumo-tint text-xs font-medium text-kumo-subtle";
	if (actor?.avatar_url) {
		return <img src={actor.avatar_url} alt="" className={cn(className, "object-cover")} />;
	}
	return (
		<span aria-hidden="true" className={className}>
			{actor ? initials(actor.name) : ""}
		</span>
	);
}

function ChangeValue({ value, kind }: { value: string | undefined; kind: "before" | "after" }) {
	const Tag = kind === "before" ? "del" : "ins";
	if (value === undefined || value === "") {
		return <span className="text-kumo-subtle">—</span>;
	}
	return (
		<Tag
			className={cn(
				"block max-h-48 overflow-y-auto rounded px-2 py-1 whitespace-pre-wrap no-underline wrap-anywhere",
				kind === "before" ? "bg-kumo-danger/10" : "bg-kumo-success-tint",
			)}
		>
			{value}
		</Tag>
	);
}

function Changes({ changes, label }: { changes: TimelineChange[]; label: string }) {
	const [open, setOpen] = useState(false);
	return (
		<Collapsible.Root open={open} onOpenChange={setOpen}>
			<Collapsible.DefaultTrigger>{label}</Collapsible.DefaultTrigger>
			<Collapsible.DefaultPanel>
				<dl className="@container flex flex-col gap-3 text-sm">
					{changes.map((change, index) => (
						<div
							key={index}
							className="grid gap-1 @lg:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)] @lg:gap-3"
						>
							<dt className="min-w-0 font-medium wrap-anywhere text-kumo-default">
								{change.label}
							</dt>
							<dd className="min-w-0">
								<ChangeValue value={change.before} kind="before" />
							</dd>
							<dd className="min-w-0">
								<ChangeValue value={change.after} kind="after" />
							</dd>
						</div>
					))}
				</dl>
			</Collapsible.DefaultPanel>
		</Collapsible.Root>
	);
}

function Item({
	item,
	onAction,
	resolveLinkTarget,
	timeFormat,
}: {
	item: TimelineItem;
	onAction: (interaction: BlockInteraction) => void;
	resolveLinkTarget?: LinkTargetResolver;
	timeFormat: Intl.DateTimeFormat;
}) {
	const date = new Date(item.timestamp);
	return (
		<li className="flex gap-3 border-b border-kumo-line py-3 last:border-0">
			<Avatar actor={item.actor} />
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
					<p className="min-w-0 text-sm wrap-anywhere text-kumo-default">{item.text}</p>
					{item.badge && (
						<Badge variant={BADGE_VARIANTS[item.badge.variant ?? "default"]}>
							{item.badge.label}
						</Badge>
					)}
				</div>
				<p className="text-xs wrap-anywhere text-kumo-subtle">
					<time dateTime={item.timestamp} title={date.toLocaleString(documentLocale())}>
						{timeFormat.format(date)}
					</time>
					{item.context ? <span> · {item.context}</span> : null}
				</p>
				{item.changes && item.changes.length > 0 && (
					<Changes
						changes={item.changes}
						label={item.changes_label ?? `${item.changes.length} changes`}
					/>
				)}
				{item.actions && item.actions.length > 0 && (
					<div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
						{item.actions.map((action, index) => (
							<span key={index} className="min-w-0">
								{renderElement(action, onAction, undefined, resolveLinkTarget)}
							</span>
						))}
					</div>
				)}
			</div>
		</li>
	);
}

export function TimelineBlockComponent({
	block,
	onAction,
	resolveLinkTarget,
}: {
	block: TimelineBlock;
	onAction: (interaction: BlockInteraction) => void;
	resolveLinkTarget?: LinkTargetResolver;
}) {
	if (block.items.length === 0) {
		return block.empty_text ? (
			<p className="py-4 text-center text-sm text-kumo-subtle">{block.empty_text}</p>
		) : null;
	}

	const locale = documentLocale();
	const now = new Date();
	const timeFormat = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
	const pageActionId = block.page_action_id;

	return (
		<div className="flex flex-col gap-4">
			{groupTimelineByDay(block.items).map(({ day, items }) => {
				const label = formatTimelineDay(day, now, locale);
				return (
					<section key={day.toISOString()} aria-label={label}>
						<h3 className="border-b border-kumo-line pb-2 text-sm font-medium text-kumo-subtle">
							{label}
						</h3>
						<ol>
							{items.map((item) => (
								<Item
									key={item.id}
									item={item}
									onAction={onAction}
									resolveLinkTarget={resolveLinkTarget}
									timeFormat={timeFormat}
								/>
							))}
						</ol>
					</section>
				);
			})}
			{block.next_cursor && pageActionId && (
				<div className="flex justify-center">
					<Button
						variant="secondary"
						onClick={() =>
							onAction({
								type: "block_action",
								action_id: pageActionId,
								block_id: block.block_id,
								value: { cursor: block.next_cursor },
							})
						}
					>
						{block.more_label ?? "Show older"}
					</Button>
				</div>
			)}
		</div>
	);
}
