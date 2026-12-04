/**
 * Who changed what on every site of a multi-site deployment, from each site's
 * audit log, for Deployment Admins.
 */

import { Banner, Button, Input, LinkButton, Loader, Select } from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { DownloadSimple } from "@phosphor-icons/react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchOrganizations, fetchSwitcherSites } from "../../lib/api";
import {
	auditCsvUrl,
	fetchAuditHistory,
	type AuditEntry,
	type AuditFilters,
} from "../../lib/api/multisite-ops.js";
import type { RollbackTarget } from "../../lib/api/rollback.js";
import { formatDate } from "../../lib/utils.js";
import { DataTable, RowMeta, tertiaryColumn } from "../DataTable.js";
import { getMutationError } from "../DialogError.js";
import { RevisionRollbackDialog } from "../revisions/RevisionRollbackDialog.js";

const ANY = "__any";

const ACTION_LABELS: Record<string, MessageDescriptor> = {
	create: msg`Created`,
	update: msg`Updated`,
	delete: msg`Deleted`,
	publish: msg`Published`,
	unpublish: msg`Unpublished`,
	schedule: msg`Scheduled`,
	unschedule: msg`Unscheduled`,
	restore: msg`Restored`,
	restore_version: msg`Restored an earlier version`,
	rollback: msg`Rolled back to an earlier version`,
	"media:upload": msg`Uploaded media`,
	"media:delete": msg`Deleted media`,
};

/** The start of a local calendar day as an ISO datetime, or undefined for an empty input. */
export function dayStart(value: string): string | undefined {
	if (!value) return undefined;
	const date = new Date(`${value}T00:00:00`);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** The start of the day after a local calendar day, so the day itself is included. */
export function dayEnd(value: string): string | undefined {
	const start = dayStart(value);
	if (!start) return undefined;
	const date = new Date(start);
	date.setDate(date.getDate() + 1);
	return date.toISOString();
}

const ROLLBACK_ACTIONS = new Set(["publish", "restore_version", "rollback"]);

/** The version a row's Roll back action restores: a rollback's offers the version it replaced. */
function rollbackRevision(entry: AuditEntry): string | null {
	return (entry.action === "rollback" ? entry.replacedRevisionId : entry.revisionId) ?? null;
}

function RollbackCell({
	entry,
	onRollBack,
	place,
}: {
	entry: AuditEntry;
	onRollBack: (entry: AuditEntry, revisionId: string) => void;
	/** Tells apart the copy in the row's column from the one under its entry, which share a row. */
	place: "column" | "meta";
}) {
	const { t } = useLingui();
	if (entry.resourceType !== "content" || !ROLLBACK_ACTIONS.has(entry.action)) return null;
	const revisionId = rollbackRevision(entry);
	const label =
		entry.action === "rollback"
			? t`Roll back to the replaced version`
			: t`Roll back to this version`;
	const available = revisionId !== null && entry.versionAvailable !== false;
	const reason = !revisionId
		? t`This entry was recorded without its version.`
		: t`This version was removed before published versions were kept.`;
	if (!available || !revisionId) {
		return (
			<span className="flex flex-col items-start gap-0.5">
				<Button
					variant="secondary"
					size="sm"
					disabled
					aria-describedby={`${entry.key}-${place}-reason`}
				>
					{label}
				</Button>
				<span id={`${entry.key}-${place}-reason`} className="text-xs text-kumo-subtle">
					{reason}
				</span>
			</span>
		);
	}
	return (
		<Button variant="secondary" size="sm" onClick={() => onRollBack(entry, revisionId)}>
			{label}
		</Button>
	);
}

export function AuditHistoryTable({
	items,
	onSelectUser,
	onRollBack,
}: {
	items: AuditEntry[];
	onSelectUser?: (userId: string) => void;
	/** Shows a Roll back action on publish, restore and rollback rows. */
	onRollBack?: (entry: AuditEntry, revisionId: string) => void;
}) {
	const { t, i18n } = useLingui();
	const actionLabel = (entry: AuditEntry) => {
		const label = ACTION_LABELS[entry.action];
		if (entry.action === "restore_version" && entry.restoredFrom) {
			return t`Restored version from ${formatDate(entry.restoredFrom, i18n.locale, {
				dateStyle: "medium",
				timeStyle: "short",
			})}`;
		}
		if (entry.action === "rollback" && entry.restoredFrom) {
			return t`Rolled back to the version from ${formatDate(entry.restoredFrom, i18n.locale, {
				dateStyle: "medium",
				timeStyle: "short",
			})}`;
		}
		return label ? t(label) : entry.action;
	};
	const who = (entry: AuditEntry) =>
		entry.userId && onSelectUser ? (
			<button
				type="button"
				className="text-start hover:text-kumo-link hover:underline"
				onClick={() => onSelectUser(entry.userId!)}
			>
				{entry.userName ?? entry.userId}
			</button>
		) : entry.userId ? (
			(entry.userName ?? entry.userId)
		) : (
			<span className="text-kumo-subtle">{t`System`}</span>
		);
	const when = (entry: AuditEntry) => (
		<time dateTime={entry.timestamp}>
			<bdi>
				{formatDate(entry.timestamp, i18n.locale, {
					dateStyle: "medium",
					timeStyle: "short",
				})}
			</bdi>
		</time>
	);
	return (
		<DataTable>
			<thead>
				<tr>
					<th scope="col" {...tertiaryColumn}>
						{t`When`}
					</th>
					<th scope="col" {...tertiaryColumn}>
						{t`Who`}
					</th>
					<th scope="col" {...tertiaryColumn}>
						{t`Action`}
					</th>
					<th scope="col">{t`Entry`}</th>
					{onRollBack ? (
						<th scope="col" {...tertiaryColumn}>
							<span className="sr-only">{t`Roll back`}</span>
						</th>
					) : null}
				</tr>
			</thead>
			<tbody>
				{items.map((entry) => (
					<tr key={entry.key}>
						<td className="text-sm whitespace-nowrap tabular-nums" {...tertiaryColumn}>
							{when(entry)}
						</td>
						<td className="text-sm" {...tertiaryColumn}>
							{who(entry)}
						</td>
						<td className="text-sm" {...tertiaryColumn}>
							{actionLabel(entry)}
						</td>
						<td className="min-w-40 text-sm">
							<span className="block leading-5 wrap-anywhere">
								{entry.title ?? entry.resourceId}
							</span>
							<span className="block text-xs leading-5 text-kumo-subtle wrap-anywhere">
								{entry.collection ? (
									<Trans>
										{entry.siteName} · {entry.orgName} · <bdi dir="ltr">{entry.collection}</bdi>
									</Trans>
								) : (
									t`${entry.siteName} · ${entry.orgName}`
								)}
							</span>
							<RowMeta priority="tertiary">
								<span className="tabular-nums">{when(entry)}</span>
								<span>{who(entry)}</span>
								<span>{actionLabel(entry)}</span>
								{onRollBack ? (
									<RollbackCell entry={entry} onRollBack={onRollBack} place="meta" />
								) : null}
							</RowMeta>
						</td>
						{onRollBack ? (
							<td className="text-sm" {...tertiaryColumn}>
								<RollbackCell entry={entry} onRollBack={onRollBack} place="column" />
							</td>
						) : null}
					</tr>
				))}
			</tbody>
		</DataTable>
	);
}

export function AuditHistoryPage() {
	const { t } = useLingui();
	const [orgId, setOrgId] = React.useState(ANY);
	const [siteId, setSiteId] = React.useState(ANY);
	const [userId, setUserId] = React.useState(ANY);
	const [action, setAction] = React.useState(ANY);
	const [collection, setCollection] = React.useState("");
	const [from, setFrom] = React.useState("");
	const [to, setTo] = React.useState("");
	const [users, setUsers] = React.useState<Map<string, string>>(() => new Map());
	const [rollback, setRollback] = React.useState<RollbackTarget | null>(null);

	const orgsQuery = useQuery({ queryKey: ["multisite", "orgs"], queryFn: fetchOrganizations });
	const sitesQuery = useQuery({
		queryKey: ["multisite", "switcher-sites"],
		queryFn: fetchSwitcherSites,
	});
	const sites = (sitesQuery.data ?? []).filter((site) => orgId === ANY || site.orgId === orgId);

	const filters: AuditFilters = {
		orgId: orgId === ANY ? undefined : orgId,
		siteId: siteId === ANY ? undefined : siteId,
		userId: userId === ANY ? undefined : userId,
		action: action === ANY ? undefined : action,
		collection: collection.trim() || undefined,
		from: dayStart(from),
		to: dayEnd(to),
	};

	const historyQuery = useInfiniteQuery({
		queryKey: ["multisite", "audit", filters],
		queryFn: ({ pageParam }) => fetchAuditHistory(filters, pageParam),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor,
	});
	const items = historyQuery.data?.pages.flatMap((page) => page.items) ?? [];

	React.useEffect(() => {
		setUsers((known) => {
			let changed = false;
			const next = new Map(known);
			for (const entry of items) {
				if (entry.userId && !next.has(entry.userId)) {
					next.set(entry.userId, entry.userName ?? entry.userId);
					changed = true;
				}
			}
			return changed ? next : known;
		});
	}, [items]);

	const orgItems = {
		[ANY]: t`All organizations`,
		...Object.fromEntries((orgsQuery.data?.items ?? []).map((org) => [org.id, org.name])),
	};
	const siteItems = {
		[ANY]: t`All sites`,
		...Object.fromEntries(sites.map((site) => [site.id, site.name])),
	};
	const userItems = { [ANY]: t`Anyone`, ...Object.fromEntries(users) };
	const actionItems = {
		[ANY]: t`Any action`,
		...Object.fromEntries(Object.entries(ACTION_LABELS).map(([key, label]) => [key, t(label)])),
	};

	return (
		<div className="space-y-6 pb-6">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div>
					<h1 className="text-2xl font-semibold leading-tight text-balance">{t`Audit history`}</h1>
					<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{t`Who changed what on every site, from each site's audit log. Sites without the Audit Log plugin have no entries.`}
					</p>
				</div>
				<LinkButton href={auditCsvUrl(filters)} variant="secondary" icon={<DownloadSimple />}>
					{t`Download CSV`}
				</LinkButton>
			</div>

			<div className="@container">
				<div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-4">
					<Select
						className="w-full min-w-0"
						label={t`Organization`}
						value={orgId}
						items={orgItems}
						onValueChange={(value) => {
							setOrgId(value === null ? ANY : String(value));
							setSiteId(ANY);
						}}
					>
						{Object.entries(orgItems).map(([value, label]) => (
							<Select.Option key={value} value={value}>
								{label}
							</Select.Option>
						))}
					</Select>
					<Select
						className="w-full min-w-0"
						label={t`Site`}
						value={siteId}
						items={siteItems}
						onValueChange={(value) => setSiteId(value === null ? ANY : String(value))}
					>
						{Object.entries(siteItems).map(([value, label]) => (
							<Select.Option key={value} value={value}>
								{label}
							</Select.Option>
						))}
					</Select>
					<Select
						className="w-full min-w-0"
						label={t`User`}
						value={userId}
						items={userItems}
						onValueChange={(value) => setUserId(value === null ? ANY : String(value))}
					>
						{Object.entries(userItems).map(([value, label]) => (
							<Select.Option key={value} value={value}>
								{label}
							</Select.Option>
						))}
					</Select>
					<Select
						className="w-full min-w-0"
						label={t`Action`}
						value={action}
						items={actionItems}
						onValueChange={(value) => setAction(value === null ? ANY : String(value))}
					>
						{Object.entries(actionItems).map(([value, label]) => (
							<Select.Option key={value} value={value}>
								{label}
							</Select.Option>
						))}
					</Select>
					<Input
						dir="ltr"
						label={t`Collection`}
						placeholder={t`For example, posts`}
						value={collection}
						onChange={(event) => setCollection(event.target.value)}
					/>
					<Input
						type="date"
						label={t`From`}
						value={from}
						onChange={(event) => setFrom(event.target.value)}
					/>
					<Input
						type="date"
						label={t`To`}
						value={to}
						onChange={(event) => setTo(event.target.value)}
					/>
				</div>
			</div>

			{historyQuery.isLoading ? (
				<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
					<Loader size="sm" />
					<span>{t`Loading...`}</span>
				</div>
			) : historyQuery.error ? (
				<Banner
					variant="error"
					role="alert"
					title={t`Failed to load audit history`}
					description={getMutationError(historyQuery.error) ?? undefined}
				/>
			) : items.length === 0 ? (
				<p className="text-sm text-kumo-subtle">{t`No changes match these filters.`}</p>
			) : (
				<>
					<AuditHistoryTable
						items={items}
						onSelectUser={setUserId}
						onRollBack={(entry, revisionId) => setRollback({ siteId: entry.siteId, revisionId })}
					/>
					{historyQuery.hasNextPage ? (
						<div className="flex justify-center">
							<Button
								variant="secondary"
								disabled={historyQuery.isFetchingNextPage}
								icon={historyQuery.isFetchingNextPage ? <Loader size="sm" /> : undefined}
								onClick={() => void historyQuery.fetchNextPage()}
							>
								{t`Load more`}
							</Button>
						</div>
					) : null}
				</>
			)}
			{rollback ? (
				<RevisionRollbackDialog open onClose={() => setRollback(null)} target={rollback} />
			) : null}
		</div>
	);
}

export default AuditHistoryPage;
