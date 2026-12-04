import { LayerCard, SkeletonLine } from "@cloudflare/kumo";
import * as React from "react";

import { cn } from "../../lib/utils.js";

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
	return (
		<LayerCard className={cn("min-w-0", className)} {...props}>
			<LayerCard.Secondary className="flex min-w-0 items-center justify-between gap-3">
				<h2 className="min-w-0 truncate">{title}</h2>
				{action && <div className="shrink-0 text-sm font-normal">{action}</div>}
			</LayerCard.Secondary>
			<LayerCard.Primary className={cn("gap-0 p-0", bodyClassName)}>{children}</LayerCard.Primary>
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
