import { Link } from "@tanstack/react-router";
import * as React from "react";

import { cn } from "../../lib/utils.js";
import { CaretNext } from "../ArrowIcons.js";
import { EditorHeader } from "../EditorHeader.js";
import { SiteContext } from "../multisite/SiteContext.js";

interface SettingsFrameProps {
	title: React.ReactNode;
	description: React.ReactNode;
	actions?: React.ReactNode;
	/** "full" uses the whole content width, as list pages do; "readable" keeps a narrower column. */
	width?: "readable" | "full";
	children: React.ReactNode;
}

export function SettingsFrame({
	title,
	description,
	actions,
	width = "full",
	children,
}: SettingsFrameProps) {
	return (
		<div className={cn("min-w-0 pb-6", width === "readable" && "max-w-4xl")}>
			<SiteContext className="mb-4" />
			<EditorHeader actions={actions}>
				<div>
					<h1 className="text-2xl font-semibold leading-tight text-balance">{title}</h1>
					<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{description}
					</p>
				</div>
			</EditorHeader>
			<div className="mt-6 @container">{children}</div>
		</div>
	);
}

/**
 * Lays a page's sections out in two columns where the content area is at least 56rem wide, and
 * in one column below that. Put it inside a SettingsFrame, whose content is the container.
 */
export const SETTINGS_GRID = "grid gap-8 @4xl:grid-cols-2 @4xl:items-start";

/** A child of SETTINGS_GRID that spans both columns, such as a form's save row. */
export const SETTINGS_GRID_WIDE = "@4xl:col-span-2";

interface SettingsSectionProps {
	title: React.ReactNode;
	description?: React.ReactNode;
	actions?: React.ReactNode;
	contentClassName?: string;
	className?: string;
	children: React.ReactNode;
}

export function SettingsSection({
	title,
	description,
	actions,
	contentClassName,
	className,
	children,
}: SettingsSectionProps) {
	const headingId = React.useId();

	return (
		<section aria-labelledby={headingId} className={cn("min-w-0", className)}>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="grid min-w-0 gap-1">
					<h2 id={headingId} className="text-lg font-semibold leading-6 text-balance">
						{title}
					</h2>
					{description && (
						<p className="max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
							{description}
						</p>
					)}
				</div>
				{actions && <div className="flex shrink-0 justify-end sm:pt-0.5">{actions}</div>}
			</div>
			<div
				className={cn(
					"@container mt-3 divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base",
					contentClassName,
				)}
			>
				{children}
			</div>
		</section>
	);
}

interface SettingRowProps {
	children: React.ReactNode;
	className?: string;
}

export function SettingRow({ children, className }: SettingRowProps) {
	return <div className={cn("px-4 py-4", className)}>{children}</div>;
}

interface SettingsNavRowProps {
	to: string;
	icon: React.ReactNode;
	title: React.ReactNode;
	description: React.ReactNode;
}

export function SettingsNavRow({ to, icon, title, description }: SettingsNavRowProps) {
	return (
		<Link
			to={to}
			className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-kumo-tint focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-kumo-brand"
		>
			<span
				className="flex h-5 w-5 shrink-0 items-center justify-center text-kumo-subtle"
				aria-hidden="true"
			>
				{icon}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-base font-medium leading-5">{title}</span>
				<span className="mt-0.5 block text-sm leading-5 text-pretty text-kumo-subtle">
					{description}
				</span>
			</span>
			<CaretNext
				className="h-5 w-5 shrink-0 text-kumo-subtle rtl:-scale-x-100"
				aria-hidden="true"
			/>
		</Link>
	);
}
