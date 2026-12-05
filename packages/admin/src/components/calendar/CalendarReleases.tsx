/**
 * The releases in the calendar's range, each one item that expands to show
 * what it holds. Their entries aren't repeated in the grid.
 */

import { Badge } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { CaretRight, Package } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";

import type { CalendarRelease } from "../../lib/api/calendar.js";
import { formatPublishingInstantWithZone } from "../../lib/publishing-datetime.js";

export function CalendarReleases({
	releases,
	collections,
}: {
	releases: readonly CalendarRelease[];
	collections: Record<string, { label: string }>;
}) {
	const { t, i18n } = useLingui();
	if (releases.length === 0) return null;
	return (
		<section aria-label={t`Releases`} className="flex flex-col gap-2">
			{releases.map((release) => {
				const counts = new Map<string, number>();
				for (const entry of release.entries) {
					counts.set(entry.collection, (counts.get(entry.collection) ?? 0) + 1);
				}
				const when = formatPublishingInstantWithZone(release.at, i18n.locale);
				return (
					<details
						key={release.id}
						className="group rounded-lg border border-kumo-line bg-kumo-base"
						data-release-id={release.id}
					>
						<summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 [&::-webkit-details-marker]:hidden">
							<CaretRight
								className="size-4 shrink-0 text-kumo-subtle transition-transform group-open:rotate-90 rtl:-scale-x-100 rtl:group-open:rotate-90"
								aria-hidden="true"
							/>
							<Package className="size-4 shrink-0 text-kumo-subtle" aria-hidden="true" />
							<span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
								{release.name}
							</span>
							<Badge variant={release.kind === "scheduled" ? "info" : "success"}>
								{release.kind === "scheduled"
									? release.status === "scheduled"
										? t`Scheduled`
										: t`Planned`
									: release.status === "reverted"
										? t`Reverted`
										: t`Published`}
							</Badge>
							<span className="text-xs text-kumo-subtle tabular-nums">{when}</span>
						</summary>
						<div className="flex flex-col gap-1 border-t border-kumo-line px-3 py-2 text-sm">
							<p className="text-kumo-subtle">
								{plural(release.entryCount, {
									one: "# entry publishes together:",
									other: "# entries publish together:",
								})}
							</p>
							<ul className="flex flex-wrap gap-x-4 gap-y-1">
								{Array.from(counts.entries(), ([collection, count]) => (
									<li key={collection}>
										{t`${collections[collection]?.label ?? collection}: ${count}`}
									</li>
								))}
							</ul>
							<Link
								to="/releases"
								search={{ release: release.id, status: "all" }}
								className="self-start font-medium text-kumo-link hover:underline"
							>
								{t`Open release`}
							</Link>
						</div>
					</details>
				);
			})}
		</section>
	);
}
