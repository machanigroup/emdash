/**
 * The health of every site in a multi-site deployment, for Deployment Admins.
 */

import { Badge, Banner, Button, Loader } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ArrowClockwise } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchSiteHealth, type SiteHealth } from "../../lib/api/multisite-ops.js";
import { useListUrlState, useLoadedPages } from "../../lib/list-url-state.js";
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { DetailsPanel } from "../DetailsPanel.js";
import { getMutationError } from "../DialogError.js";
import { PagedDataTable, type CursorPagination, type PagedColumn } from "../PagedDataTable.js";

/** Problems worth flagging on a site's row; empty when the site looks healthy. */
export function siteHealthProblems(
	site: SiteHealth,
): Array<"database" | "webhook" | "backup" | "media" | "scheduled"> {
	if (site.status !== "active") return [];
	if (!site.database.reachable) return ["database"];
	const problems: Array<"database" | "webhook" | "backup" | "media" | "scheduled"> = [];
	if (site.lastWebhook?.status === "failed") problems.push("webhook");
	if (site.backup && !site.backup.lastAt) problems.push("backup");
	if (site.media?.unregisteredFiles) problems.push("media");
	if (site.scheduled && (site.scheduled.overdue > 0 || site.scheduled.rejected > 0)) {
		problems.push("scheduled");
	}
	return problems;
}

function Muted({ children }: { children: React.ReactNode }) {
	return <span className="block text-xs leading-5 text-kumo-subtle">{children}</span>;
}

function When({ at }: { at: string }) {
	const { i18n } = useLingui();
	return (
		<time
			dateTime={at}
			title={formatDate(at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })}
		>
			<bdi>{formatRelativeTime(at, i18n.locale)}</bdi>
		</time>
	);
}

function DatabaseCell({ site }: { site: SiteHealth }) {
	const { t } = useLingui();
	if (site.status !== "active") return <Badge variant="neutral">{t`Disabled`}</Badge>;
	if (!site.database.reachable) return <Badge variant="error">{t`Unreachable`}</Badge>;
	const latency = site.database.latencyMs ?? 0;
	return (
		<>
			<Badge variant="success">{t`Reachable`}</Badge>
			<Muted>{t`${latency} ms`}</Muted>
		</>
	);
}

function PublishCell({ site }: { site: SiteHealth }) {
	const { t } = useLingui();
	const webhook = site.lastWebhook;
	const httpStatus = webhook?.httpStatus;
	return (
		<>
			<span className="block text-sm leading-5 whitespace-nowrap">
				{site.lastPublish ? <When at={site.lastPublish.at} /> : t`Nothing published`}
			</span>
			{webhook ? (
				webhook.status === "success" ? (
					<Muted>{t`Webhook delivered`}</Muted>
				) : (
					<Badge variant="error">
						{httpStatus ? t`Webhook failed (HTTP ${httpStatus})` : t`Webhook failed`}
					</Badge>
				)
			) : (
				<Muted>{t`No webhook calls`}</Muted>
			)}
		</>
	);
}

function BackupCell({ site }: { site: SiteHealth }) {
	const { t } = useLingui();
	if (!site.backup) return <Muted>{t`Unknown`}</Muted>;
	return (
		<>
			{site.backup.lastAt ? (
				<span className="block text-sm leading-5 whitespace-nowrap">
					<When at={site.backup.lastAt} />
				</span>
			) : (
				<Badge variant="warning">{t`No backups`}</Badge>
			)}
			<Muted>{site.backup.scheduled ? t`Daily backups on` : t`Daily backups off`}</Muted>
		</>
	);
}

function MediaCell({ site }: { site: SiteHealth }) {
	const { t } = useLingui();
	if (!site.media) return <Muted>{t`Unknown`}</Muted>;
	const { count, unregisteredFiles, scanComplete } = site.media;
	return (
		<>
			<span className="block text-sm leading-5 whitespace-nowrap tabular-nums">
				{plural(count, { one: "# file", other: "# files" })}
			</span>
			{unregisteredFiles === null ? (
				<Muted>{t`Storage not checked`}</Muted>
			) : unregisteredFiles > 0 ? (
				<Badge variant="warning">
					{scanComplete
						? plural(unregisteredFiles, {
								one: "# unregistered file",
								other: "# unregistered files",
							})
						: plural(unregisteredFiles, {
								one: "At least # unregistered file",
								other: "At least # unregistered files",
							})}
				</Badge>
			) : (
				<Muted>
					{scanComplete ? t`No unregistered files` : t`No unregistered files found so far`}
				</Muted>
			)}
		</>
	);
}

function ScheduledCell({ site }: { site: SiteHealth }) {
	const { t } = useLingui();
	const scheduled = site.scheduled;
	if (!scheduled) return <Muted>{t`Unknown`}</Muted>;
	return (
		<div className="flex flex-col items-start gap-1">
			<span className="text-sm leading-5 whitespace-nowrap tabular-nums">
				{plural(scheduled.upcoming, { one: "# upcoming", other: "# upcoming" })}
			</span>
			{scheduled.overdue > 0 && (
				<Badge variant="error">
					{plural(scheduled.overdue, {
						one: "# not published on time",
						other: "# not published on time",
					})}
				</Badge>
			)}
			{scheduled.rejected > 0 && (
				<Badge variant="error">
					{plural(scheduled.rejected, {
						one: "# refused by a policy",
						other: "# refused by a policy",
					})}
				</Badge>
			)}
			{scheduled.scheduler.status !== "healthy" &&
				(scheduled.upcoming > 0 || scheduled.overdue > 0) && (
					<Muted>
						{scheduled.scheduler.status === "stale"
							? t`Scheduler hasn't run recently`
							: t`Scheduler hasn't run yet`}
					</Muted>
				)}
		</div>
	);
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className="grid min-w-0 content-start gap-1">
			<dt className="text-xs leading-5 text-kumo-subtle">{label}</dt>
			<dd className="flex min-w-0 flex-col items-start gap-1">{children}</dd>
		</div>
	);
}

/** Every check of one site, for its details panel. */
export function SiteHealthDetails({ site }: { site: SiteHealth }) {
	const { t } = useLingui();
	return (
		<dl className="grid gap-4">
			<Detail label={t`Organization`}>
				<span className="text-sm wrap-anywhere">{site.orgName}</span>
			</Detail>
			<Detail label={t`Database`}>
				<DatabaseCell site={site} />
			</Detail>
			<Detail label={t`Last publish`}>
				<PublishCell site={site} />
			</Detail>
			<Detail label={t`Last backup`}>
				<BackupCell site={site} />
			</Detail>
			<Detail label={t`Media`}>
				<MediaCell site={site} />
			</Detail>
			<Detail label={t`Scheduled`}>
				<ScheduledCell site={site} />
			</Detail>
		</dl>
	);
}

/** A check's value, or nothing for a site that is disabled or can't be reached. */
function active(site: SiteHealth, render: () => React.ReactNode) {
	return site.status === "active" && site.database.reachable ? render() : null;
}

/** One line per site: each check's headline, with the rest in the site's details. */
export function SiteHealthTable({
	items,
	pagination,
	onOpen,
	selectedKey,
}: {
	items: SiteHealth[];
	pagination?: CursorPagination;
	onOpen?: (site: SiteHealth) => void;
	selectedKey?: string | null;
}) {
	const { t, i18n } = useLingui();
	const columns: PagedColumn<SiteHealth>[] = [
		{ key: "site", label: t`Site`, render: (site) => site.siteName },
		{
			key: "status",
			label: t`Status`,
			width: "9rem",
			render: (site) => {
				if (site.status !== "active") return <Badge variant="neutral">{t`Disabled`}</Badge>;
				if (!site.database.reachable) return <Badge variant="error">{t`Unreachable`}</Badge>;
				const problems = siteHealthProblems(site).length;
				return problems > 0 ? (
					<Badge variant="warning">
						{plural(problems, { one: "# problem", other: "# problems" })}
					</Badge>
				) : (
					<Badge variant="success">{t`Healthy`}</Badge>
				);
			},
			title: (site) =>
				site.database.reachable
					? t`Database answered in ${site.database.latencyMs ?? 0} ms`
					: undefined,
		},
		{
			key: "organization",
			label: t`Organization`,
			render: (site) => site.orgName,
			hideable: true,
			hiddenByDefault: true,
		},
		{
			key: "publish",
			label: t`Last publish`,
			hideable: true,
			render: (site) =>
				active(site, () =>
					site.lastWebhook?.status === "failed" ? (
						<Badge variant="error">{t`Webhook failed`}</Badge>
					) : site.lastPublish ? (
						<When at={site.lastPublish.at} />
					) : (
						<span className="text-kumo-subtle">{t`Never`}</span>
					),
				),
		},
		{
			key: "backup",
			label: t`Last backup`,
			hideable: true,
			render: (site) =>
				active(site, () =>
					!site.backup ? (
						<span className="text-kumo-subtle">{t`Unknown`}</span>
					) : site.backup.lastAt ? (
						<When at={site.backup.lastAt} />
					) : (
						<Badge variant="warning">{t`No backups`}</Badge>
					),
				),
		},
		{
			key: "media",
			label: t`Media`,
			hideable: true,
			hiddenByDefault: true,
			render: (site) =>
				active(site, () =>
					!site.media ? (
						<span className="text-kumo-subtle">{t`Unknown`}</span>
					) : site.media.unregisteredFiles ? (
						<Badge variant="warning">
							{plural(site.media.unregisteredFiles, {
								one: "# unregistered",
								other: "# unregistered",
							})}
						</Badge>
					) : (
						plural(site.media.count, { one: "# file", other: "# files" })
					),
				),
		},
		{
			key: "scheduled",
			label: t`Scheduled`,
			hideable: true,
			hiddenByDefault: true,
			render: (site) =>
				active(site, () =>
					!site.scheduled ? (
						<span className="text-kumo-subtle">{t`Unknown`}</span>
					) : site.scheduled.overdue + site.scheduled.rejected > 0 ? (
						<Badge variant="error">
							{plural(site.scheduled.overdue + site.scheduled.rejected, {
								one: "# not published",
								other: "# not published",
							})}
						</Badge>
					) : (
						t`${i18n.number(site.scheduled.upcoming)} upcoming`
					),
				),
		},
	];
	return (
		<PagedDataTable
			fill
			label={t`Sites`}
			columns={columns}
			rows={items}
			rowKey={(site) => site.siteId}
			preferencesKey="site-health"
			onRowOpen={onOpen}
			openLabel={(site) => t`Show checks for ${site.siteName}`}
			selectedKey={selectedKey}
			pagination={pagination}
			empty={t`No sites yet.`}
		/>
	);
}

export function SiteHealthPage() {
	const { t, i18n } = useLingui();
	const { data, isLoading, error, refetch, isFetching } = useQuery({
		queryKey: ["multisite", "health"],
		queryFn: fetchSiteHealth,
	});
	const checkedAt = data ? formatDate(data.checkedAt, i18n.locale, { timeStyle: "short" }) : "";
	const needsAttention = data?.items.filter((site) => siteHealthProblems(site).length > 0) ?? [];
	const named = needsAttention
		.slice(0, 3)
		.map((site) => site.siteName)
		.join(", ");
	const more = i18n.number(needsAttention.length - 3);
	const attentionSummary = needsAttention.length > 3 ? t`${named} and ${more} more` : named;
	const state = useListUrlState();
	const { rows, pagination } = useLoadedPages({ state, rows: data?.items ?? [] });
	const openId = state.get("site");
	const open = openId ? data?.items.find((site) => site.siteId === openId) : undefined;

	return (
		<div className="space-y-6 pb-6">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<h1 className="text-2xl font-semibold leading-tight text-balance">{t`Site health`}</h1>
					<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{t`Each site's database, last publish and webhook call, last backup, media, and scheduled publishing.`}
					</p>
				</div>
				<div className="flex items-center gap-3">
					{data ? (
						<span className="text-xs text-kumo-subtle">{t`Checked ${checkedAt}`}</span>
					) : null}
					<Button
						variant="secondary"
						icon={isFetching ? <Loader size="sm" /> : <ArrowClockwise />}
						disabled={isFetching}
						onClick={() => void refetch()}
					>
						{t`Check again`}
					</Button>
				</div>
			</div>

			{isLoading ? (
				<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
					<Loader size="sm" />
					<span>{t`Checking sites...`}</span>
				</div>
			) : error || !data ? (
				<Banner
					variant="error"
					role="alert"
					title={t`Failed to check site health`}
					description={getMutationError(error) ?? undefined}
				/>
			) : (
				<>
					{needsAttention.length > 0 ? (
						<Banner
							variant="alert"
							title={plural(needsAttention.length, {
								one: "# site needs attention",
								other: "# sites need attention",
							})}
							description={attentionSummary}
						/>
					) : null}
					<SiteHealthTable
						items={rows}
						pagination={pagination}
						selectedKey={open?.siteId ?? null}
						onOpen={(site) => state.set({ site: site.siteId })}
					/>
					{open && (
						<DetailsPanel title={open.siteName} onClose={() => state.set({ site: null })}>
							<SiteHealthDetails site={open} />
						</DetailsPanel>
					)}
				</>
			)}
		</div>
	);
}

export default SiteHealthPage;
