/**
 * Who changed what on every site of a multi-site deployment, from each site's
 * audit log, for Group admins.
 */

import { Button, Input, LinkButton, Select } from "@cloudflare/kumo";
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
import { retryUnlessTimeout, timeoutSignal } from "../../lib/api/query-timeout.js";
import type { RollbackTarget } from "../../lib/api/rollback.js";
import { cursorQuery, useCursorPages, useListUrlState } from "../../lib/list-url-state.js";
import { cn, formatDate } from "../../lib/utils.js";
import { DetailsPanel } from "../DetailsPanel.js";
import { LoadError } from "../LoadError.js";
import { PagedDataTable, type CursorPagination, type PagedColumn } from "../PagedDataTable.js";
import { RevisionRollbackDialog } from "../revisions/RevisionRollbackDialog.js";
import { FILTER_CONTROL_SIZE } from "../TableToolbar.js";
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

type Sentence = (who: string, entry: string) => MessageDescriptor;

/** Each action said in words, such as "Priya published “Old news”". */
const ACTION_SENTENCES: Record<string, Sentence> = {
	create: (who, entry) => msg`${who} created ${entry}`,
	update: (who, entry) => msg`${who} edited ${entry}`,
	delete: (who, entry) => msg`${who} deleted ${entry}`,
	publish: (who, entry) => msg`${who} published ${entry}`,
	unpublish: (who, entry) => msg`${who} unpublished ${entry}`,
	schedule: (who, entry) => msg`${who} scheduled ${entry} to publish later`,
	unschedule: (who, entry) => msg`${who} cancelled the scheduled publishing of ${entry}`,
	restore: (who, entry) => msg`${who} restored ${entry} from the trash`,
	restore_version: (who, entry) => msg`${who} restored an earlier version of ${entry}`,
	rollback: (who, entry) => msg`${who} rolled ${entry} back to an earlier version`,
	"media:upload": (who, entry) => msg`${who} uploaded ${entry}`,
	"media:delete": (who, entry) => msg`${who} deleted the file ${entry}`,
	org_member_add: (who) => msg`${who} added a member to a company`,
	org_member_remove: (who) => msg`${who} removed a member from a company`,
	org_member_role: (who) => msg`${who} changed a member's company role`,
	fga_tuple_write: (who) => msg`${who} gave extra access`,
	fga_tuple_delete: (who) => msg`${who} took back extra access`,
};

/**
 * The key an action is described under: content actions may come with a `content:` prefix.
 */
function actionKey(action: string): string {
	return action.startsWith("content:") ? action.slice("content:".length) : action;
}

/** An action without a description of its own, in words: "org_member_add" reads "org member add". */
function readableAction(action: string): string {
	return action.replace(/[:_]+/g, " ").trim();
}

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
		const label = ACTION_LABELS[actionKey(entry.action)];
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
		return label ? t(label) : readableAction(entry.action);
	};
}

/** Who made a change, in words: their name, or EmDash for changes nobody made by hand. */
function useWho() {
	const { t } = useLingui();
	return (entry: AuditEntry) => (entry.userId ? (entry.userName ?? entry.userId) : t`EmDash`);
}

/** A change in one sentence, such as "Priya published “Old news”". */
export function useActionSentence() {
	const { t, i18n } = useLingui();
	const who = useWho();
	return (entry: AuditEntry) => {
		const name = who(entry);
		const subject = entry.title
			? t`“${entry.title}”`
			: entry.resourceType === "media"
				? t`a file`
				: t`an entry`;
		if (entry.restoredFrom && (entry.action === "restore_version" || entry.action === "rollback")) {
			const date = formatDate(entry.restoredFrom, i18n.locale, {
				dateStyle: "medium",
				timeStyle: "short",
			});
			return entry.action === "rollback"
				? t`${name} rolled ${subject} back to the version from ${date}`
				: t`${name} restored the version of ${subject} from ${date}`;
		}
		const sentence = ACTION_SENTENCES[actionKey(entry.action)];
		if (sentence) return t(sentence(name, subject));
		const action = readableAction(entry.action);
		return t`${name}: ${action} ${subject}`;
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
	const sentence = useActionSentence();
	const who = useWho();
	const columns: PagedColumn<AuditEntry>[] = [
		{
			key: "change",
			label: t`What happened`,
			render: sentence,
		},
		{
			key: "site",
			label: t`Site`,
			width: "14rem",
			render: (entry) => t`${entry.siteName} · ${entry.orgName}`,
			hideable: true,
		},
		{
			key: "when",
			label: t`When`,
			width: "11rem",
			render: (entry) => <When at={entry.timestamp} />,
			title: (entry) => entry.timestamp,
		},
		{
			key: "who",
			label: t`Who`,
			width: "10rem",
			render: who,
			hideable: true,
			hiddenByDefault: true,
		},
		{
			key: "action",
			label: t`Action`,
			width: "10rem",
			render: actionLabel,
			hideable: true,
			hiddenByDefault: true,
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
	];
	const card = (entry: AuditEntry) => (
		<>
			<span className="line-clamp-2 font-medium text-pretty text-kumo-default">
				<bdi>{sentence(entry)}</bdi>
			</span>
			<span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-kumo-subtle">
				<When at={entry.timestamp} />
				<span aria-hidden="true">·</span>
				<bdi className="min-w-0 truncate">{t`${entry.siteName} · ${entry.orgName}`}</bdi>
			</span>
		</>
	);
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
			card={card}
			openLabel={(entry) => t`Show the change to ${entry.title ?? entry.resourceId}`}
			selectedKey={selectedKey}
			pagination={pagination}
			toolbar={toolbar}
			empty={t`No changes match these filters.`}
		/>
	);
}

/**
 * One filter. In the toolbar its control says what it filters; in the phone's filter sheet, where
 * the filters stack, its name shows above it too.
 */
function FilterField({
	label,
	className,
	children,
}: {
	label: string;
	className?: string;
	children: React.ReactNode;
}) {
	return (
		<div className={cn("grid w-full min-w-0 gap-1", className)}>
			<span aria-hidden="true" className="text-xs text-kumo-subtle @3xl:hidden">
				{label}
			</span>
			{children}
		</div>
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
	const sentence = useActionSentence();
	const siteName = entry.siteName;
	return (
		<div className="grid gap-6">
			<p className="text-base leading-6 text-pretty">
				<bdi>{sentence(entry)}</bdi> {t`on ${siteName}`}
			</p>
			<dl className="grid gap-4">
				{detailRow(t`Action`, actionLabel(entry))}
				{detailRow(t`When`, <When at={entry.timestamp} />)}
				{detailRow(
					t`Who`,
					entry.userId ? (
						(entry.userName ?? entry.userId)
					) : (
						<span className="text-kumo-subtle">{t`EmDash`}</span>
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
		queryFn: ({ signal }) =>
			fetchAuditHistory(filters, cursor, limit, { signal: timeoutSignal(signal) }),
		placeholderData: keepPreviousData,
		retry: retryUnlessTimeout,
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
		[ANY]: t`All companies`,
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
		<FilterField label={label} className="@md:w-40">
			<Select
				size={FILTER_CONTROL_SIZE}
				className="w-full min-w-0"
				aria-label={label}
				value={value}
				items={options}
				onValueChange={(next) => onChange(filterValue(next))}
			/>
		</FilterField>
	);

	const activeFilters =
		[orgId, siteId, userId, action].filter((value) => value !== ANY).length +
		[collection, from, to].filter(Boolean).length;
	const toolbar = (
		<ToolbarFilters
			active={activeFilters}
			onClear={() =>
				setFilter({
					org: null,
					site: null,
					user: null,
					action: null,
					collection: null,
					from: null,
					to: null,
				})
			}
		>
			{filter(t`Company`, orgId, orgItems, (next) => setFilter({ org: next, site: null }))}
			{filter(t`Site`, siteId, siteItems, (next) => setFilter({ site: next }))}
			{filter(t`User`, userId, userItems, (next) => setFilter({ user: next }))}
			{filter(t`Action`, action, actionItems, (next) => setFilter({ action: next }))}
			<FilterField label={t`Collection`} className="@md:w-36">
				<form
					onSubmit={(event) => {
						event.preventDefault();
						setFilter({ collection: collectionDraft.trim() || null });
					}}
				>
					<Input
						size={FILTER_CONTROL_SIZE}
						dir="ltr"
						aria-label={t`Collection`}
						placeholder={t`Collection`}
						value={collectionDraft}
						onChange={(event) => setCollectionDraft(event.target.value)}
						onBlur={() => setFilter({ collection: collectionDraft.trim() || null })}
					/>
				</form>
			</FilterField>
			<FilterField label={t`From`} className="@md:w-36">
				<Input
					size={FILTER_CONTROL_SIZE}
					type="date"
					aria-label={t`From`}
					value={from}
					onChange={(event) => setFilter({ from: event.target.value || null })}
				/>
			</FilterField>
			<FilterField label={t`To`} className="@md:w-36">
				<Input
					size={FILTER_CONTROL_SIZE}
					type="date"
					aria-label={t`To`}
					value={to}
					onChange={(event) => setFilter({ to: event.target.value || null })}
				/>
			</FilterField>
		</ToolbarFilters>
	);

	return (
		<div className="space-y-4 sm:space-y-6">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<h1 className="text-xl font-semibold leading-tight text-balance sm:text-2xl">
						{t`Audit history`}
					</h1>
					<p className="mt-1 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{t`Every change on every site, newest first. Select a change to see its details. Sites without the Audit Log plugin have no entries.`}
					</p>
				</div>
				<LinkButton
					href={auditCsvUrl(filters)}
					variant="secondary"
					icon={<DownloadSimple aria-hidden="true" />}
					className="shrink-0"
				>
					<span className="max-sm:sr-only">{t`Download CSV`}</span>
				</LinkButton>
			</div>

			{historyQuery.error ? (
				<LoadError
					title={t`Failed to load audit history`}
					error={historyQuery.error}
					onRetry={() => void historyQuery.refetch()}
					retrying={historyQuery.isFetching}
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
