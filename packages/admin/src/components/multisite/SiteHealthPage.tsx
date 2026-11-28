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
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { DataTable } from "../DataTable.js";
import { getMutationError } from "../DialogError.js";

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
			<span className="block text-sm leading-5">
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
				<span className="block text-sm leading-5">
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
			<span className="block text-sm leading-5 tabular-nums">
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
			<span className="text-sm leading-5 tabular-nums">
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

export function SiteHealthTable({ items }: { items: SiteHealth[] }) {
	const { t } = useLingui();
	return (
		<DataTable>
			<thead>
				<tr>
					<th scope="col">{t`Site`}</th>
					<th scope="col">{t`Database`}</th>
					<th scope="col">{t`Last publish`}</th>
					<th scope="col">{t`Last backup`}</th>
					<th scope="col">{t`Media`}</th>
					<th scope="col">{t`Scheduled`}</th>
				</tr>
			</thead>
			<tbody>
				{items.map((site) => (
					<tr key={site.siteId}>
						<th scope="row" className="text-start font-normal">
							<span className="block text-sm font-medium leading-5">{site.siteName}</span>
							<Muted>{site.orgName}</Muted>
						</th>
						<td>
							<DatabaseCell site={site} />
						</td>
						<td>
							<PublishCell site={site} />
						</td>
						<td>
							<BackupCell site={site} />
						</td>
						<td>
							<MediaCell site={site} />
						</td>
						<td>
							<ScheduledCell site={site} />
						</td>
					</tr>
				))}
			</tbody>
		</DataTable>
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

	return (
		<div className="space-y-6 pb-6">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<h1 className="text-2xl font-semibold leading-tight text-balance">{t`Site health`}</h1>
					<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{t`Each site's database, last publish and webhook call, last backup, media, and scheduled publishing.`}
					</p>
				</div>
				<Button
					variant="secondary"
					icon={isFetching ? <Loader size="sm" /> : <ArrowClockwise />}
					disabled={isFetching}
					onClick={() => void refetch()}
				>
					{t`Check again`}
				</Button>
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
							description={needsAttention.map((site) => site.siteName).join(", ")}
						/>
					) : null}
					{data.items.length > 0 ? (
						<SiteHealthTable items={data.items} />
					) : (
						<p className="text-sm text-kumo-subtle">{t`No sites yet.`}</p>
					)}
					<p className="text-xs text-kumo-subtle">{t`Checked ${checkedAt}`}</p>
				</>
			)}
		</div>
	);
}

export default SiteHealthPage;
