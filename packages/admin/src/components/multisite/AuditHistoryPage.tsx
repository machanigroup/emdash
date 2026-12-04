/**
 * Who changed what on every site of a multi-site deployment, from each site's
 * audit log, for Deployment Admins.
 */

import { Banner, Button, Input, LinkButton, Select } from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { DownloadSimple } from "@phosphor-icons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchOrganizations, fetchSwitcherSites } from "../../lib/api";
import {
	auditCsvUrl,
	fetchAuditHistory,
	type AuditEntry,
	type AuditFilters,
} from "../../lib/api/multisite-ops.js";
import type { RollbackTarget } from "../../lib/api/rollback.js";
import { cursorQuery, useCursorPages, useListUrlState } from "../../lib/list-url-state.js";
import { formatDate } from "../../lib/utils.js";
import { DetailsPanel } from "../DetailsPanel.js";
import { getMutationError } from "../DialogError.js";
import { PagedDataTable, type CursorPagination, type PagedColumn } from "../PagedDataTable.js";
import { RevisionRollbackDialog } from "../revisions/RevisionRollbackDialog.js";
import { ToolbarFilters } from "../ToolbarFilters.js";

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

function useActionLabel() {
	const { t, i18n } = useLingui();
	return (entry: AuditEntry) => {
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
}

function When({ at }: { at: string }) {
	const { i18n } = useLingui();
	return (
		<time dateTime={at}>
			<bdi>{formatDate(at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })}</bdi>
		</time>
	);
}

/** One line per change, newest first. Each row opens the change's details. */
export function AuditHistoryTable({
	items,
	pagination,
	toolbar,
	loading,
	onOpen,
	selectedKey,
}: {
	items: AuditEntry[];
	pagination?: CursorPagination;
	toolbar?: React.ReactNode;
	loading?: boolean;
	onOpen?: (entry: AuditEntry) => void;
	selectedKey?: string | null;
}) {
	const { t } = useLingui();
	const actionLabel = useActionLabel();
	const columns: PagedColumn<AuditEntry>[] = [
		{
			key: "entry",
			label: t`Entry`,
			render: (entry) => entry.title ?? entry.resourceId,
		},
		{
			key: "site",
			label: t`Site`,
			render: (entry) => t`${entry.siteName} · ${entry.orgName}`,
			hideable: true,
		},
		{
			key: "action",
			label: t`Action`,
			render: actionLabel,
			hideable: true,
		},
		{
			key: "who",
			label: t`Who`,
			render: (entry) =>
				entry.userId ? (
					(entry.userName ?? entry.userId)
				) : (
					<span className="text-kumo-subtle">{t`System`}</span>
				),
			title: (entry) => entry.userName ?? entry.userId ?? undefined,
			hideable: true,
		},
		{
			key: "collection",
			label: t`Collection`,
			width: "9rem",
			render: (entry) => (entry.collection ? <bdi dir="ltr">{entry.collection}</bdi> : null),
			title: (entry) => entry.collection ?? undefined,
			hideable: true,
			hiddenByDefault: true,
		},
		{
			key: "when",
			label: t`When`,
			width: "9rem",
			render: (entry) => <When at={entry.timestamp} />,
			title: (entry) => entry.timestamp,
		},
	];
	return (
		<PagedDataTable
			fill
			label={t`Audit history`}
			columns={columns}
			rows={items}
			rowKey={(entry) => entry.key}
			loading={loading}
			preferencesKey="audit-history"
			onRowOpen={onOpen}
			openLabel={(entry) => t`Show the change to ${entry.title ?? entry.resourceId}`}
			selectedKey={selectedKey}
			pagination={pagination}
			toolbar={toolbar}
			empty={t`No changes match these filters.`}
		/>
	);
}

function detailRow(label: string, value: React.ReactNode) {
	return (
		<div className="grid gap-1">
			<dt className="text-xs text-kumo-subtle">{label}</dt>
			<dd className="text-sm wrap-anywhere">{value}</dd>
		</div>
	);
}

/** What one change was, for its details panel, with filters and Roll back. */
function AuditEntryDetails({
	entry,
	onSelectUser,
	onRollBack,
}: {
	entry: AuditEntry;
	onSelectUser: (userId: string) => void;
	onRollBack: (entry: AuditEntry, revisionId: string) => void;
}) {
	const { t } = useLingui();
	const actionLabel = useActionLabel();
	return (
		<div className="grid gap-6">
			<dl className="grid gap-4">
				{detailRow(t`Action`, actionLabel(entry))}
				{detailRow(t`When`, <When at={entry.timestamp} />)}
				{detailRow(
					t`Who`,
					entry.userId ? (
						(entry.userName ?? entry.userId)
					) : (
						<span className="text-kumo-subtle">{t`System`}</span>
					),
				)}
				{detailRow(t`Site`, t`${entry.siteName} · ${entry.orgName}`)}
				{entry.collection
					? detailRow(t`Collection`, <bdi dir="ltr">{entry.collection}</bdi>)
					: null}
				{detailRow(t`Entry ID`, <bdi dir="ltr">{entry.resourceId}</bdi>)}
			</dl>
			<div className="flex flex-wrap items-start gap-2">
				{entry.userId ? (
					<Button variant="secondary" size="sm" onClick={() => onSelectUser(entry.userId!)}>
						{t`Show only this person's changes`}
					</Button>
				) : null}
				<RollbackCell entry={entry} onRollBack={onRollBack} place="column" />
			</div>
		</div>
	);
}

export function AuditHistoryPage() {
	const { t } = useLingui();
	const state = useListUrlState();
	const orgId = state.get("org") || ANY;
	const siteId = state.get("site") || ANY;
	const userId = state.get("user") || ANY;
	const action = state.get("action") || ANY;
	const collection = state.get("collection");
	const from = state.get("from");
	const to = state.get("to");
	const [collectionDraft, setCollectionDraft] = React.useState(collection);
	React.useEffect(() => setCollectionDraft(collection), [collection]);
	const [users, setUsers] = React.useState<Map<string, string>>(() => new Map());
	const [rollback, setRollback] = React.useState<RollbackTarget | null>(null);
	const setFilter = (patch: Record<string, string | null>) =>
		state.set({ ...patch, cursor: null, entry: null });
	const filterValue = (value: unknown) =>
		typeof value === "string" && value !== ANY ? value : null;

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

	const { cursor, limit } = cursorQuery(state);
	const historyQuery = useQuery({
		queryKey: ["multisite", "audit", filters, cursor, limit],
		queryFn: () => fetchAuditHistory(filters, cursor, limit),
		placeholderData: keepPreviousData,
	});
	const items = React.useMemo(() => historyQuery.data?.items ?? [], [historyQuery.data]);
	const pagination = useCursorPages({
		state,
		listKey: `audit|${JSON.stringify(filters)}`,
		nextCursor: historyQuery.data?.nextCursor,
		shown: items.length,
	});
	const openKey = state.get("entry");
	const open = openKey ? items.find((entry) => entry.key === openKey) : undefined;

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
	const filter = (
		label: string,
		value: string,
		options: Record<string, string>,
		onChange: (value: string | null) => void,
	) => (
		<div className="w-full min-w-0 @md:w-40">
			<Select
				size="sm"
				className="w-full min-w-0"
				aria-label={label}
				value={value}
				items={options}
				onValueChange={(next) => onChange(filterValue(next))}
			/>
		</div>
	);

	const activeFilters =
		[orgId, siteId, userId, action].filter((value) => value !== ANY).length +
		[collection, from, to].filter(Boolean).length;
	const toolbar = (
		<ToolbarFilters active={activeFilters}>
			{filter(t`Organization`, orgId, orgItems, (next) => setFilter({ org: next, site: null }))}
			{filter(t`Site`, siteId, siteItems, (next) => setFilter({ site: next }))}
			{filter(t`User`, userId, userItems, (next) => setFilter({ user: next }))}
			{filter(t`Action`, action, actionItems, (next) => setFilter({ action: next }))}
			<form
				className="w-full min-w-0 @md:w-36"
				onSubmit={(event) => {
					event.preventDefault();
					setFilter({ collection: collectionDraft.trim() || null });
				}}
			>
				<Input
					size="sm"
					dir="ltr"
					aria-label={t`Collection`}
					placeholder={t`Collection`}
					value={collectionDraft}
					onChange={(event) => setCollectionDraft(event.target.value)}
					onBlur={() => setFilter({ collection: collectionDraft.trim() || null })}
				/>
			</form>
			<div className="w-full min-w-0 @md:w-36">
				<Input
					size="sm"
					type="date"
					aria-label={t`From`}
					value={from}
					onChange={(event) => setFilter({ from: event.target.value || null })}
				/>
			</div>
			<div className="w-full min-w-0 @md:w-36">
				<Input
					size="sm"
					type="date"
					aria-label={t`To`}
					value={to}
					onChange={(event) => setFilter({ to: event.target.value || null })}
				/>
			</div>
		</ToolbarFilters>
	);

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

			{historyQuery.error ? (
				<Banner
					variant="error"
					role="alert"
					title={t`Failed to load audit history`}
					description={getMutationError(historyQuery.error) ?? undefined}
				/>
			) : (
				<AuditHistoryTable
					items={items}
					loading={historyQuery.isFetching}
					pagination={pagination}
					toolbar={toolbar}
					selectedKey={open?.key ?? null}
					onOpen={(entry) => state.set({ entry: entry.key })}
				/>
			)}
			{open ? (
				<DetailsPanel
					title={open.title ?? open.resourceId}
					onClose={() => state.set({ entry: null })}
				>
					<AuditEntryDetails
						entry={open}
						onSelectUser={(id) => setFilter({ user: id })}
						onRollBack={(entry, revisionId) => {
							state.set({ entry: null });
							setRollback({ siteId: entry.siteId, revisionId });
						}}
					/>
				</DetailsPanel>
			) : null}
			{rollback ? (
				<RevisionRollbackDialog open onClose={() => setRollback(null)} target={rollback} />
			) : null}
		</div>
	);
}

export default AuditHistoryPage;
