/**
 * The dashboard's operations widgets for the current site.
 */

import { Badge } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, type LinkProps } from "@tanstack/react-router";
import * as React from "react";

import type {
	DashboardActivityItem,
	DashboardLeads,
	DashboardPublishing,
	DashboardSiteHealth,
	OverviewEntry,
} from "../../lib/api/dashboard-overview.js";
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { ArrowNext } from "../ArrowIcons";
import {
	CARD_ROW_CLASSES,
	CARD_STATIC_ROW_CLASSES,
	CardEmpty,
	CardError,
	CardSkeleton,
	DashboardCard,
} from "./DashboardCard.js";

/** A route that exists only once the review cycle is installed. */
const REVIEWS_PATH = "/reviews" as LinkProps["to"];
const FORMS_PLUGIN_ID = "emdash-forms";
/** Scheduled backups older than this count as failing. */
const BACKUP_STALE_MS = 2 * 24 * 60 * 60 * 1000;

function When({ at }: { at: string }) {
	const { i18n } = useLingui();
	return (
		<time
			dateTime={at}
			title={formatDate(at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })}
			className="whitespace-nowrap"
		>
			<bdi>{formatRelativeTime(at, i18n.locale)}</bdi>
		</time>
	);
}

function CountBadge({ count, tone }: { count: number; tone: "error" | "warning" | "neutral" }) {
	const { i18n } = useLingui();
	return (
		<Badge variant={count > 0 ? tone : "neutral"} className="tabular-nums">
			{i18n.number(count)}
		</Badge>
	);
}

function CardLink({ to, children }: { to: LinkProps["to"]; children: React.ReactNode }) {
	return (
		<Link
			to={to}
			className="inline-flex items-center gap-1 rounded-sm text-kumo-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand"
		>
			{children}
			<ArrowNext aria-hidden="true" className="size-3.5" />
		</Link>
	);
}

// --- Needs attention ---

export type SiteHealthProblem = "webhook" | "backup" | "scheduled" | "scheduler";

/** The checks of the current site that are failing. */
export function siteHealthProblems(
	health: DashboardSiteHealth,
	now = new Date(),
): SiteHealthProblem[] {
	const problems: SiteHealthProblem[] = [];
	if (health.lastWebhook?.status === "failed") problems.push("webhook");
	if (health.backup?.scheduled) {
		const lastAt = health.backup.lastAt ? Date.parse(health.backup.lastAt) : Number.NaN;
		if (Number.isNaN(lastAt) || now.getTime() - lastAt > BACKUP_STALE_MS) problems.push("backup");
	}
	if (health.scheduled && (health.scheduled.overdue > 0 || health.scheduled.rejected > 0)) {
		problems.push("scheduled");
	}
	if (health.scheduled?.scheduler.status === "stale") problems.push("scheduler");
	return problems;
}

export interface AttentionCounts {
	/** Null when the site has no review cycle, or the user can't review. */
	reviews: number | null;
	/** Null when the server has no notifications inbox. */
	unread: number | null;
	/** Null when the user can't see site health. */
	failingChecks: number | null;
	/** Scheduled entries that are overdue or a policy refused; null when the user can't see drafts. */
	scheduledProblems: number | null;
}

export function attentionTotal(counts: AttentionCounts): number {
	return (
		(counts.reviews ?? 0) +
		(counts.unread ?? 0) +
		(counts.failingChecks ?? 0) +
		(counts.scheduledProblems ?? 0)
	);
}

export function NeedsAttention({ counts, loading }: { counts: AttentionCounts; loading: boolean }) {
	const { t } = useLingui();
	const total = attentionTotal(counts);
	const rows: Array<{
		id: string;
		label: string;
		count: number;
		tone: "error" | "warning";
		to?: LinkProps["to"];
	}> = [];
	if (counts.reviews !== null) {
		rows.push({
			id: "reviews",
			label: t`Waiting for my review`,
			count: counts.reviews,
			tone: "warning",
			to: REVIEWS_PATH,
		});
	}
	if (counts.unread !== null) {
		rows.push({
			id: "unread",
			label: t`Unread notifications and mentions`,
			count: counts.unread,
			tone: "warning",
		});
	}
	if (counts.failingChecks !== null) {
		rows.push({
			id: "health",
			label: t`Failing site checks`,
			count: counts.failingChecks,
			tone: "error",
		});
	}
	if (counts.scheduledProblems !== null) {
		rows.push({
			id: "scheduled",
			label: t`Didn't publish on schedule`,
			count: counts.scheduledProblems,
			tone: "error",
			to: "/calendar",
		});
	}

	return (
		<DashboardCard title={t`Needs attention`} data-testid="dashboard-needs-attention">
			{loading ? (
				<CardSkeleton rows={3} />
			) : (
				<>
					{total === 0 && (
						<CardEmpty title={t`All clear`}>
							{t`Nothing is waiting for you. New reviews, mentions and failing checks show up here.`}
						</CardEmpty>
					)}
					{rows.length > 0 && (
						<ul className="divide-y divide-kumo-line border-t border-kumo-line first:border-t-0">
							{rows.map((row) => {
								const content = (
									<>
										<span dir="auto" className="min-w-0 text-pretty">
											{row.label}
										</span>
										<CountBadge count={row.count} tone={row.tone} />
									</>
								);
								return (
									<li key={row.id} data-testid={`attention-${row.id}`}>
										{row.to && row.count > 0 ? (
											<Link to={row.to} className={CARD_ROW_CLASSES}>
												{content}
											</Link>
										) : (
											<div className={CARD_STATIC_ROW_CLASSES}>{content}</div>
										)}
									</li>
								);
							})}
						</ul>
					)}
				</>
			)}
		</DashboardCard>
	);
}

// --- Publishing ---

function EntryRows({ entries, mineLabel }: { entries: OverviewEntry[]; mineLabel?: string }) {
	const { t } = useLingui();
	return (
		<ul className="divide-y divide-kumo-line">
			{entries.map((entry) => {
				const title = entry.title || t`Untitled`;
				return (
					<li key={`${entry.collection}:${entry.id}`}>
						<Link
							to="/content/$collection/$id"
							params={{ collection: entry.collection, id: entry.id }}
							search={entry.locale ? { locale: entry.locale } : {}}
							className={CARD_ROW_CLASSES}
						>
							<span className="grid min-w-0 gap-0.5">
								<span dir="auto" title={title} className="truncate font-medium">
									{title}
								</span>
								<span dir="auto" className="truncate text-xs text-kumo-subtle">
									{entry.collectionLabel}
								</span>
							</span>
							<span className="flex shrink-0 items-center gap-2 text-sm text-kumo-subtle">
								{mineLabel && entry.mine && <Badge variant="neutral">{mineLabel}</Badge>}
								<When at={entry.at} />
							</span>
						</Link>
					</li>
				);
			})}
		</ul>
	);
}

function SubHeading({ children }: { children: React.ReactNode }) {
	return (
		<h3 className="border-b border-kumo-line px-4 pt-3 pb-2 text-xs font-medium tracking-wide text-kumo-subtle uppercase">
			{children}
		</h3>
	);
}

export function Publishing({
	data,
	loading,
	error,
	showCalendar,
}: {
	data?: DashboardPublishing;
	loading: boolean;
	error: boolean;
	showCalendar: boolean;
}) {
	const { t } = useLingui();
	return (
		<DashboardCard
			title={t`Publishing`}
			data-testid="dashboard-publishing"
			action={showCalendar ? <CardLink to="/calendar">{t`Calendar`}</CardLink> : undefined}
		>
			{loading ? (
				<CardSkeleton rows={4} />
			) : error || !data ? (
				<CardError>{t`Could not load publishing activity`}</CardError>
			) : (
				<>
					<section aria-label={t`Recently published`}>
						<SubHeading>{t`Recently published`}</SubHeading>
						{data.recentlyPublished.length === 0 ? (
							<CardEmpty title={t`Nothing published yet`}>
								{t`Entries you publish show up here.`}
							</CardEmpty>
						) : (
							<EntryRows entries={data.recentlyPublished} />
						)}
					</section>
					<section aria-label={t`Drafts in progress`}>
						<SubHeading>
							{plural(data.draftCount, {
								one: "Drafts in progress (#)",
								other: "Drafts in progress (#)",
							})}
						</SubHeading>
						{data.drafts.length === 0 ? (
							<CardEmpty title={t`No drafts in progress`}>
								{t`Start an entry with the buttons above and save it as a draft.`}
							</CardEmpty>
						) : (
							<EntryRows entries={data.drafts} mineLabel={t`Yours`} />
						)}
					</section>
				</>
			)}
		</DashboardCard>
	);
}

// --- Leads ---

export function Leads({
	data,
	loading,
	error,
}: {
	data?: DashboardLeads;
	loading: boolean;
	error: boolean;
}) {
	const { t, i18n } = useLingui();
	const since = data
		? formatDate(data.since, i18n.locale, { dateStyle: "medium", timeStyle: "short" })
		: "";
	return (
		<DashboardCard
			title={t`New leads`}
			data-testid="dashboard-leads"
			action={
				<Link
					to="/plugins/$pluginId/$"
					params={{ pluginId: FORMS_PLUGIN_ID, _splat: "submissions" }}
					className="inline-flex items-center gap-1 rounded-sm text-kumo-brand hover:underline"
				>
					{t`Submissions`}
					<ArrowNext aria-hidden="true" className="size-3.5" />
				</Link>
			}
		>
			{loading ? (
				<CardSkeleton rows={3} />
			) : error || !data ? (
				<CardError>{t`Could not load form submissions`}</CardError>
			) : data.formCount === 0 ? (
				<CardEmpty title={t`No forms yet`}>
					{t`Create a form in Forms and add it to a page to start collecting leads.`}
				</CardEmpty>
			) : (
				<>
					<div className="flex items-baseline gap-2 px-4 pt-4 pb-3">
						<span className="text-3xl leading-none font-semibold tabular-nums">
							{i18n.number(data.total)}
						</span>
						<span className="min-w-0 text-sm text-pretty text-kumo-subtle">
							{plural(data.total, {
								one: "new submission since your last visit",
								other: "new submissions since your last visit",
							})}
							<span className="sr-only">
								{" "}
								<bdi>{since}</bdi>
							</span>
						</span>
					</div>
					{data.forms.length === 0 ? (
						<CardEmpty title={t`No new submissions`}>
							{t`Nothing has come in since ${since}.`}
						</CardEmpty>
					) : (
						<ul className="divide-y divide-kumo-line border-t border-kumo-line">
							{data.forms.map((form) => (
								<li key={form.id} className={CARD_STATIC_ROW_CLASSES}>
									<span dir="auto" title={form.name} className="truncate font-medium">
										{form.name}
									</span>
									<CountBadge count={form.count} tone="warning" />
								</li>
							))}
						</ul>
					)}
				</>
			)}
		</DashboardCard>
	);
}

// --- Site health ---

type HealthTone = "success" | "warning" | "error" | "neutral";

function HealthRow({
	label,
	tone,
	status,
	detail,
}: {
	label: string;
	tone: HealthTone;
	status: React.ReactNode;
	detail?: React.ReactNode;
}) {
	return (
		<div className="flex min-h-11 min-w-0 items-center justify-between gap-3 px-4 py-2">
			<dt className="min-w-0 text-pretty">{label}</dt>
			<dd className="flex min-w-0 flex-col items-end gap-0.5 text-end">
				{tone === "neutral" ? (
					<span className="text-sm">{status}</span>
				) : (
					<Badge variant={tone}>{status}</Badge>
				)}
				{detail && <span className="text-xs text-kumo-subtle">{detail}</span>}
			</dd>
		</div>
	);
}

export function SiteHealthCard({
	data,
	loading,
	error,
}: {
	data?: DashboardSiteHealth;
	loading: boolean;
	error: boolean;
}) {
	const { t } = useLingui();
	const problems = data ? siteHealthProblems(data) : [];
	return (
		<DashboardCard
			title={t`Site health`}
			id="dashboard-site-health"
			data-testid="dashboard-site-health"
			action={
				data ? (
					problems.length === 0 ? (
						<Badge variant="success">{t`All checks pass`}</Badge>
					) : (
						<Badge variant="error">
							{plural(problems.length, { one: "# check failing", other: "# checks failing" })}
						</Badge>
					)
				) : undefined
			}
		>
			{loading ? (
				<CardSkeleton rows={5} />
			) : error || !data ? (
				<CardError>{t`Could not check the site's health`}</CardError>
			) : (
				<dl className="divide-y divide-kumo-line">
					<HealthRow label={t`Database`} tone="success" status={t`Reachable`} />
					<HealthRow
						label={t`Last publish`}
						tone="neutral"
						status={data.lastPublish ? <When at={data.lastPublish.at} /> : t`Nothing yet`}
					/>
					<HealthRow
						label={t`Publish notices`}
						tone={
							!data.lastWebhook
								? "neutral"
								: data.lastWebhook.status === "success"
									? "success"
									: "error"
						}
						status={
							!data.lastWebhook
								? t`None sent`
								: data.lastWebhook.status === "success"
									? t`Delivered`
									: data.lastWebhook.httpStatus
										? t`Failed (HTTP ${data.lastWebhook.httpStatus})`
										: t`Failed`
						}
						detail={data.lastWebhook ? <When at={data.lastWebhook.at} /> : undefined}
					/>
					<HealthRow
						label={t`Last backup`}
						tone={
							problems.includes("backup") ? "error" : data.backup?.lastAt ? "success" : "neutral"
						}
						status={
							data.backup?.lastAt ? (
								<When at={data.backup.lastAt} />
							) : data.backup && !data.backup.storage ? (
								t`No storage`
							) : (
								t`No backups`
							)
						}
						detail={
							data.backup
								? data.backup.scheduled
									? t`Daily backups on`
									: t`Daily backups off`
								: undefined
						}
					/>
					<HealthRow
						label={t`Scheduled publishing`}
						tone={
							problems.includes("scheduled") || problems.includes("scheduler")
								? "error"
								: data.scheduled?.scheduler.status === "healthy"
									? "success"
									: "neutral"
						}
						status={
							!data.scheduled
								? t`Unknown`
								: data.scheduled.overdue + data.scheduled.rejected > 0
									? plural(data.scheduled.overdue + data.scheduled.rejected, {
											one: "# item didn't publish",
											other: "# items didn't publish",
										})
									: data.scheduled.scheduler.status === "stale"
										? t`Scheduler stopped`
										: data.scheduled.scheduler.status === "healthy"
											? t`Running`
											: t`Not run yet`
						}
						detail={
							data.scheduled && data.scheduled.upcoming > 0
								? plural(data.scheduled.upcoming, { one: "# coming up", other: "# coming up" })
								: undefined
						}
					/>
				</dl>
			)}
		</DashboardCard>
	);
}

// --- Team activity ---

/** Stands in for the entry's title in the translated sentence, so the title can be laid out on its own. */
const TITLE_MARK = "\u{E000}";

function useActivitySentence() {
	const { t } = useLingui();
	const template = (item: DashboardActivityItem, who: string, what: string) => {
		switch (item.action) {
			case "create":
				return t`${who} created ${what}`;
			case "publish":
				return t`${who} published ${what}`;
			case "unpublish":
				return t`${who} unpublished ${what}`;
			case "schedule":
				return t`${who} scheduled ${what}`;
			case "delete":
			case "media:delete":
				return t`${who} deleted ${what}`;
			case "restore":
			case "restore_version":
			case "rollback":
				return t`${who} restored ${what}`;
			case "media:upload":
				return t`${who} uploaded ${what}`;
			default:
				return t`${who} edited ${what}`;
		}
	};
	return (item: DashboardActivityItem) => {
		const who = item.userName ?? (item.userId ? t`A former member` : t`EmDash`);
		const what = item.title ?? (item.resourceType === "media" ? t`a file` : t`an entry`);
		const [before = "", after = ""] = template(item, who, TITLE_MARK).split(TITLE_MARK);
		return { text: before + what + after, before, what, after };
	};
}

export function TeamActivity({
	items,
	loading,
	error,
}: {
	items?: DashboardActivityItem[];
	loading: boolean;
	error: boolean;
}) {
	const { t } = useLingui();
	const sentence = useActivitySentence();
	return (
		<DashboardCard title={t`Team activity`} data-testid="dashboard-team-activity">
			{loading ? (
				<CardSkeleton rows={4} />
			) : error || !items ? (
				<CardError>{t`Could not load team activity`}</CardError>
			) : items.length === 0 ? (
				<CardEmpty title={t`No activity yet`}>
					{t`When your team edits or publishes, you'll see who changed what here.`}
				</CardEmpty>
			) : (
				<ul className="divide-y divide-kumo-line">
					{items.map((item) => {
						const { text, before, what, after } = sentence(item);
						const body = (
							<>
								<span title={text} className="flex min-w-0 whitespace-pre">
									{before && <span className="shrink-0">{before}</span>}
									<bdi dir="auto" className="min-w-0 truncate">
										{what}
									</bdi>
									{after && <span className="shrink-0">{after}</span>}
								</span>
								<span className="shrink-0 text-sm text-kumo-subtle">
									<When at={item.at} />
								</span>
							</>
						);
						const linkable =
							item.resourceType === "content" &&
							item.collection &&
							item.resourceId &&
							!item.action.includes("delete");
						return (
							<li key={item.key}>
								{linkable ? (
									<Link
										to="/content/$collection/$id"
										params={{ collection: item.collection!, id: item.resourceId }}
										className={CARD_ROW_CLASSES}
									>
										{body}
									</Link>
								) : (
									<div className={CARD_STATIC_ROW_CLASSES}>{body}</div>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</DashboardCard>
	);
}
