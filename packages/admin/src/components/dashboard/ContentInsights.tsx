/**
 * Content insights for the current site: what's stuck and what's stale.
 */

import { Badge, LayerCard, SkeletonLine } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as React from "react";

import {
	fetchDashboardInsights,
	type DashboardInsights,
	type InsightEntry,
	type InsightList,
} from "../../lib/api/tasks.js";
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { UserAvatar } from "../UserAvatar.js";
import { DashboardCard } from "./DashboardCard.js";

export const INSIGHTS_QUERY_KEY = ["dashboard", "insights"] as const;

function Card({
	title,
	children,
	testId,
}: {
	title: React.ReactNode;
	children: React.ReactNode;
	testId?: string;
}) {
	return (
		<LayerCard className="min-w-0" data-testid={testId}>
			<LayerCard.Secondary className="flex min-w-0 items-center justify-between gap-3">
				<h3 className="min-w-0 truncate">{title}</h3>
			</LayerCard.Secondary>
			<LayerCard.Primary className="gap-0 p-0">{children}</LayerCard.Primary>
		</LayerCard>
	);
}

function Tile({
	label,
	count,
	hint,
	to,
	tone,
}: {
	label: string;
	count: number;
	hint: string;
	to?: LinkProps["to"];
	tone: "warning" | "neutral";
}) {
	const { i18n } = useLingui();
	const body = (
		<>
			<span className="text-sm text-kumo-subtle">{label}</span>
			<span className="flex items-baseline gap-2">
				<span className="text-2xl font-semibold tabular-nums">{i18n.number(count)}</span>
				{count > 0 && tone === "warning" && <Badge variant="warning">{hint}</Badge>}
			</span>
		</>
	);
	const className =
		"flex min-w-0 flex-col gap-1 rounded-lg border border-kumo-line bg-kumo-base px-4 py-3";
	return to ? (
		<Link
			to={to}
			className={`${className} no-underline hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-brand`}
		>
			{body}
		</Link>
	) : (
		<div className={className}>{body}</div>
	);
}

function EntryList({
	list,
	empty,
	at,
}: {
	list: InsightList;
	empty: string;
	at: (entry: InsightEntry) => string;
}) {
	const { t } = useLingui();
	if (list.items.length === 0) {
		return <p className="px-4 py-4 text-sm text-kumo-subtle">{empty}</p>;
	}
	return (
		<>
			<ul className="max-h-72 divide-y divide-kumo-line overflow-y-auto">
				{list.items.map((entry) => (
					<li key={`${entry.collection}:${entry.id}`}>
						<Link
							to="/content/$collection/$id"
							params={{ collection: entry.collection, id: entry.id }}
							search={entry.locale ? { locale: entry.locale } : {}}
							className="flex min-h-11 min-w-0 items-center justify-between gap-3 px-4 py-2 no-underline hover:bg-kumo-tint focus-visible:bg-kumo-tint"
						>
							<span className="grid min-w-0">
								<span className="truncate text-sm font-medium" dir="auto">
									{entry.title}
								</span>
								<span className="truncate text-xs text-kumo-subtle">
									{entry.collectionLabel} · {at(entry)}
								</span>
							</span>
							{entry.owner ? (
								<span className="flex shrink-0 items-center gap-1.5 text-xs text-kumo-subtle">
									<UserAvatar user={entry.owner} size={18} />
									<bdi className="hidden max-w-28 truncate sm:inline" dir="auto">
										{entry.owner.name?.trim() || t`Unnamed person`}
									</bdi>
								</span>
							) : null}
						</Link>
					</li>
				))}
			</ul>
			{list.total > list.items.length && (
				<p className="border-t border-kumo-line px-4 py-2 text-xs text-kumo-subtle">
					{t`Showing ${list.items.length} of ${list.total}`}
				</p>
			)}
		</>
	);
}

/** Entries published in each of the last 12 weeks, as bars with a table for screen readers. */
function PublishedChart({ weeks }: { weeks: DashboardInsights["publishedPerWeek"] }) {
	const { t, i18n } = useLingui();
	const max = Math.max(1, ...weeks.map((week) => week.count));
	const total = weeks.reduce((sum, week) => sum + week.count, 0);
	const label = (weekStart: string) =>
		formatDate(`${weekStart}T12:00:00Z`, i18n.locale, { month: "short", day: "numeric" });
	return (
		<div className="px-4 py-3">
			<p className="mb-3 text-sm text-kumo-subtle">
				{plural(total, {
					one: "# entry published in the last 12 weeks",
					other: "# entries published in the last 12 weeks",
				})}
			</p>
			<div className="flex h-28 items-end gap-1" aria-hidden="true" data-testid="published-chart">
				{weeks.map((week) => (
					<div key={week.weekStart} className="flex h-full min-w-0 flex-1 flex-col justify-end">
						<div
							className="w-full rounded-t-sm bg-kumo-brand"
							style={{ height: `${Math.max(week.count > 0 ? 4 : 1, (week.count / max) * 100)}%` }}
							title={t`Week of ${label(week.weekStart)}: ${i18n.number(week.count)}`}
						/>
					</div>
				))}
			</div>
			<div className="mt-1 flex justify-between text-xs text-kumo-subtle" aria-hidden="true">
				<span>{label(weeks[0]?.weekStart ?? "")}</span>
				<span>{label(weeks.at(-1)?.weekStart ?? "")}</span>
			</div>
			<table className="sr-only">
				<caption>{t`Entries published per week`}</caption>
				<thead>
					<tr>
						<th scope="col">{t`Week of`}</th>
						<th scope="col">{t`Published`}</th>
					</tr>
				</thead>
				<tbody>
					{weeks.map((week) => (
						<tr key={week.weekStart}>
							<td>{label(week.weekStart)}</td>
							<td>{week.count}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/**
 * Drafts nobody touched for two weeks, entries in review, publishing per week,
 * pages not updated for six months, what's scheduled this week, and missing
 * SEO descriptions and alt text. Each item opens the entry or the list it is in.
 */
export function ContentInsights({
	showCalendar = true,
	card = false,
}: {
	showCalendar?: boolean;
	/** Render as a dashboard card that fills its grid cell and scrolls inside itself. */
	card?: boolean;
}) {
	const { t, i18n } = useLingui();
	const insights = useQuery({
		queryKey: INSIGHTS_QUERY_KEY,
		queryFn: fetchDashboardInsights,
		retry: false,
	});
	const data = insights.data;
	const since = (entry: InsightEntry) => t`saved ${formatRelativeTime(entry.at, i18n.locale)}`;

	const body = insights.isLoading ? (
		<div className="space-y-3" aria-hidden="true">
			<SkeletonLine blockHeight={64} minWidth={90} maxWidth={100} />
			<SkeletonLine blockHeight={160} minWidth={90} maxWidth={100} />
		</div>
	) : insights.isError || !data ? (
		<p className="text-sm text-kumo-subtle">{t`Insights couldn't be loaded.`}</p>
	) : (
		<>
			<div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
				<Tile
					label={t`Drafts idle for 14+ days`}
					count={data.staleDrafts.total}
					hint={t`Stuck`}
					tone="warning"
				/>
				<Tile
					label={t`In review`}
					count={data.inReview.total}
					hint={t`Waiting`}
					tone="warning"
					to="/reviews"
				/>
				<Tile
					label={t`Not updated for 6+ months`}
					count={data.notUpdated.total}
					hint={t`Stale`}
					tone="warning"
				/>
				<Tile
					label={t`Scheduled this week`}
					count={data.scheduledThisWeek.total}
					hint=""
					tone="neutral"
					to={showCalendar ? "/calendar" : undefined}
				/>
				<Tile
					label={t`Missing SEO description`}
					count={data.missingSeoDescription.total}
					hint={t`Fix`}
					tone="warning"
				/>
				<Tile
					label={t`Images without alt text`}
					count={data.imagesMissingAlt}
					hint={t`Fix`}
					tone="warning"
					to="/media"
				/>
			</div>
			<div className="grid grid-cols-1 items-start gap-4 @3xl:grid-cols-2">
				<Card title={t`Published per week`} testId="insights-published">
					<PublishedChart weeks={data.publishedPerWeek} />
				</Card>
				<Card title={t`Drafts idle for 14+ days`} testId="insights-stale-drafts">
					<EntryList
						list={data.staleDrafts}
						empty={t`No draft has been idle that long.`}
						at={since}
					/>
				</Card>
				<Card title={t`Not updated for 6+ months`} testId="insights-not-updated">
					<EntryList
						list={data.notUpdated}
						empty={t`Everything published was updated recently.`}
						at={since}
					/>
				</Card>
				<Card title={t`Scheduled this week`} testId="insights-scheduled">
					<EntryList
						list={data.scheduledThisWeek}
						empty={t`Nothing is scheduled for the next 7 days.`}
						at={(entry) =>
							formatDate(entry.at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })
						}
					/>
				</Card>
				{data.missingSeoDescription.byCollection.length > 0 && (
					<Card title={t`Missing SEO description`} testId="insights-seo">
						<ul className="divide-y divide-kumo-line">
							{data.missingSeoDescription.byCollection.map((row) => (
								<li key={row.collection}>
									<Link
										to="/content/$collection"
										params={{ collection: row.collection }}
										search={{ locale: undefined }}
										className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm no-underline hover:bg-kumo-tint"
									>
										<span className="truncate">{row.label}</span>
										<span className="tabular-nums text-kumo-subtle">{i18n.number(row.count)}</span>
									</Link>
								</li>
							))}
						</ul>
					</Card>
				)}
			</div>
		</>
	);

	if (card) {
		return (
			<DashboardCard
				title={t`Insights`}
				data-testid="content-insights"
				bodyClassName="@container space-y-4 p-4"
			>
				{body}
			</DashboardCard>
		);
	}

	return (
		<section
			aria-labelledby="content-insights-heading"
			className="@container space-y-4"
			data-testid="content-insights"
		>
			<h2 id="content-insights-heading" className="text-lg font-semibold">
				{t`Insights`}
			</h2>
			{body}
		</section>
	);
}
