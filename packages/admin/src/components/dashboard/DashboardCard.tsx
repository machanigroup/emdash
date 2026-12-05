import { LayerCard, SkeletonLine } from "@cloudflare/kumo";
import * as React from "react";

import { cn } from "../../lib/utils.js";

/**
 * The least height a dashboard card keeps: its header and about three rows of its body. The grid
 * never gives a card less; cards that don't fit move to the dashboard's next page instead.
 */
export const DASHBOARD_CARD_MIN_HEIGHT_REM = 11;

/** A dashboard card fills its grid cell and never shrinks below its minimum height. */
export const DASHBOARD_CARD_CLASSES = "min-h-44 flex-1";

/**
 * A dashboard card's body takes the card's height under its title and scrolls when its content is
 * longer. On phones, where the dashboard itself scrolls, it stops at 20rem.
 */
export const DASHBOARD_CARD_BODY_CLASSES =
	"max-h-80 min-h-0 flex-1 shrink overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-kumo-focus focus-visible:ring-inset @md:max-h-none";

/**
 * A card body scrolls, so keyboard users must be able to reach it even when it holds no link or
 * button (WCAG 2.1.1). It is a named region so a screen reader says which card has focus.
 */
export function dashboardCardBodyProps(
	label: { "aria-label": string } | { "aria-labelledby": string },
) {
	return { tabIndex: 0, role: "region", ...label } as const;
}

/** A dashboard widget: a titled card whose body fills the rest. */
export function DashboardCard({
	title,
	action,
	children,
	className,
	bodyClassName,
	...props
}: {
	title: React.ReactNode;
	action?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
	bodyClassName?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "title">) {
	const titleId = React.useId();
	return (
		<LayerCard className={cn("min-w-0", DASHBOARD_CARD_CLASSES, className)} {...props}>
			<LayerCard.Secondary className="flex min-w-0 items-center justify-between gap-3">
				<h2 id={titleId} className="min-w-0 truncate">
					{title}
				</h2>
				{action && <div className="shrink-0 text-sm font-normal">{action}</div>}
			</LayerCard.Secondary>
			<LayerCard.Primary
				className={cn("gap-0 p-0", DASHBOARD_CARD_BODY_CLASSES, bodyClassName)}
				{...dashboardCardBodyProps({ "aria-labelledby": titleId })}
			>
				{children}
			</LayerCard.Primary>
		</LayerCard>
	);
}

export function CardSkeleton({ rows = 3 }: { rows?: number }) {
	return (
		<div className="space-y-3 p-4" aria-hidden="true">
			{Array.from({ length: rows }, (_, i) => (
				<SkeletonLine key={i} blockHeight={20} minWidth={55} maxWidth={95} />
			))}
		</div>
	);
}

/** What an empty widget says, and what to do about it. */
export function CardEmpty({ title, children }: { title: string; children?: React.ReactNode }) {
	return (
		<div className="px-4 py-4 text-sm leading-5">
			<p className="font-medium text-pretty">{title}</p>
			{children && <p className="mt-1 text-pretty text-kumo-subtle">{children}</p>}
		</div>
	);
}

export function CardError({ children }: { children: React.ReactNode }) {
	return <p className="px-4 py-4 text-sm leading-5 text-pretty text-kumo-subtle">{children}</p>;
}

export const CARD_ROW_CLASSES =
	"flex min-h-11 min-w-0 items-center justify-between gap-3 px-4 py-2 outline-none hover:bg-emdash-hover focus-visible:bg-emdash-hover focus-visible:ring-2 focus-visible:ring-kumo-focus focus-visible:ring-inset";

export const CARD_STATIC_ROW_CLASSES =
	"flex min-h-11 min-w-0 items-center justify-between gap-3 px-4 py-2";
