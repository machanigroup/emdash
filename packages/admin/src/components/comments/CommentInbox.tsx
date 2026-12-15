/**
 * Comment moderation inbox.
 *
 * Status tabs (Pending, Approved, Spam, Trash), search, collection filter,
 * table with row actions, bulk selection, and detail slide-over.
 */

import { Badge, Button, Checkbox, DropdownMenu, Select } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	Check,
	CheckCircle,
	ClockCountdown,
	ShieldWarning,
	Trash,
	Warning,
} from "@phosphor-icons/react";
import * as React from "react";

import type {
	AdminComment,
	CommentCounts,
	CommentStatus,
	BulkAction,
} from "../../lib/api/comments.js";
import { formatDate } from "../../lib/utils.js";
import { ADMIN_NAV_ICONS } from "../admin-navigation-icons.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { DataTableBulkBar, RowActionsMenu, cellCodeClassName, keepRowFocus } from "../DataTable.js";
import { PagedDataTable, type CursorPagination, type PagedColumn } from "../PagedDataTable.js";
import { PageHeader } from "../PageHeader.js";
import { FILTER_CONTROL_CLASS, TableToolbarSearch } from "../TableToolbar.js";
import { CommentDetail } from "./CommentDetail.js";

/** The collection filter's "All collections" value: an empty value would show as a placeholder. */
const ALL_COLLECTIONS = "__all__";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface CommentInboxProps {
	comments: AdminComment[];
	counts: CommentCounts;
	isLoading: boolean;
	/** The pager under the table, for a list the server pages. */
	pagination?: CursorPagination;
	collections: Record<string, { label: string }>;
	activeStatus: CommentStatus;
	onStatusChange: (status: CommentStatus) => void;
	collectionFilter: string;
	onCollectionFilterChange: (collection: string) => void;
	searchQuery: string;
	onSearchChange: (query: string) => void;
	onCommentStatusChange: (id: string, status: CommentStatus) => Promise<unknown>;
	/** Rejects when the delete fails, so its dialog can stay open and show `deleteError`. */
	onCommentDelete: (id: string) => Promise<unknown>;
	/** Rejects when the action fails, so the selection survives for a retry. */
	onBulkAction: (ids: string[], action: BulkAction) => Promise<unknown>;
	isAdmin: boolean;
	isStatusPending: boolean;
	deleteError: unknown;
	onDeleteErrorReset: () => void;
	bulkError: unknown;
	onBulkErrorReset: () => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const STATUS_TAB_CLASS_NAME = "flex-1 justify-center text-xs sm:flex-none sm:text-sm";
const STATUS_TAB_ICON_CLASS_NAME = "size-3.5 shrink-0 sm:size-4";
const STATUS_TAB_LABEL_CLASS_NAME = "flex items-center gap-1 sm:gap-1.5";
const STATUS_TAB_RENDER = (
	<button
		type="button"
		style={{ paddingInline: "clamp(0.1875rem, calc(10vw - 1.8125rem), 0.625rem)" }}
	/>
);

export function CommentInbox({
	comments,
	counts,
	isLoading,
	pagination,
	collections,
	activeStatus,
	onStatusChange,
	collectionFilter,
	onCollectionFilterChange,
	searchQuery,
	onSearchChange,
	onCommentStatusChange,
	onCommentDelete,
	onBulkAction,
	isAdmin,
	isStatusPending,
	deleteError,
	onDeleteErrorReset,
	bulkError,
	onBulkErrorReset,
}: CommentInboxProps) {
	const { t, i18n } = useLingui();

	// Selection state
	const [selected, setSelected] = React.useState<Set<string>>(new Set());
	const [detailComment, setDetailComment] = React.useState<AdminComment | null>(null);
	const [deleteId, setDeleteId] = React.useState<string | null>(null);
	const [bulkDeleteOpen, setBulkDeleteOpen] = React.useState(false);
	// The comments the dialog asks to delete. Not read from the selection, which
	// clears while the dialog is still on screen.
	const [bulkDeleteIds, setBulkDeleteIds] = React.useState<string[]>([]);
	// Set only while a bulk action runs. `isStatusPending` also covers a single row's
	// action, which isn't working on the selection.
	const [bulkRunning, setBulkRunning] = React.useState(false);

	// Reset the selection when the tab, the filters or the page change
	React.useEffect(() => {
		setSelected(new Set());
	}, [activeStatus, collectionFilter, searchQuery, comments]);

	const clearSelection = React.useCallback(() => setSelected(new Set()), []);

	// When a moderated comment leaves the list, keyboard focus moves to the row taking its place.
	const trayRef = React.useRef<HTMLDivElement>(null);
	React.useEffect(() => {
		const tray = trayRef.current;
		return tray ? keepRowFocus(tray) : undefined;
	}, []);

	// Bulk select
	const allOnPageSelected = comments.length > 0 && comments.every((c) => selected.has(c.id));

	const toggleAll = () => {
		setSelected((prev) => {
			const next = new Set(prev);
			if (allOnPageSelected) {
				for (const c of comments) next.delete(c.id);
			} else {
				for (const c of comments) next.add(c.id);
			}
			return next;
		});
	};

	const toggleOne = (id: string) => {
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});
	};

	const runBulk = (ids: string[], action: BulkAction) => {
		setBulkRunning(true);
		return onBulkAction(ids, action)
			.then(clearSelection)
			.finally(() => setBulkRunning(false));
	};

	const handleBulk = (action: BulkAction) => {
		if (selected.size === 0) return;
		// The page reports a failure in a toast.
		runBulk([...selected], action).catch(() => {});
	};

	// Collection filter items
	// "All collections" is a value of its own, so it shows in the normal text colour rather than
	// as a placeholder.
	const collectionItems: Record<string, string> = { [ALL_COLLECTIONS]: t`All collections` };
	for (const [slug, config] of Object.entries(collections)) {
		collectionItems[slug] = config.label;
	}

	const searchPlaceholder = t`Search comments...`;

	const actionsFor = (comment: AdminComment) => (
		<CommentActions
			comment={comment}
			isSelected={selected.has(comment.id)}
			onToggle={() => toggleOne(comment.id)}
			onStatusChange={(id, status) => {
				void onCommentStatusChange(id, status).then(clearSelection);
			}}
			onDelete={(id) => {
				setDeleteId(id);
				onDeleteErrorReset();
			}}
			isAdmin={isAdmin}
			isStatusPending={isStatusPending}
		/>
	);

	const columns: PagedColumn<AdminComment>[] = [
		{
			key: "author",
			label: t`Author`,
			title: (comment) => comment.authorName,
			render: (comment) => <bdi dir="auto">{comment.authorName}</bdi>,
		},
		{
			key: "comment",
			label: t`Comment`,
			title: (comment) => comment.body,
			render: (comment) => <bdi dir="auto">{comment.body}</bdi>,
		},
		{
			key: "email",
			label: t`Email`,
			hideable: true,
			render: (comment) => <bdi dir="ltr">{comment.authorEmail}</bdi>,
		},
		{
			key: "collection",
			label: t`Content`,
			hideable: true,
			render: (comment) => <span className={cellCodeClassName}>{comment.collection}</span>,
		},
		{
			key: "date",
			label: t`Date`,
			hideable: true,
			render: (comment) => <bdi>{formatDate(new Date(comment.createdAt), i18n.locale)}</bdi>,
		},
		{
			key: "actions",
			label: t`Actions`,
			align: "end",
			render: actionsFor,
			actions: true,
		},
	];

	return (
		<div className="space-y-6">
			<PageHeader
				title={t`Comments`}
				description={t`Review and moderate comments across your content.`}
				value={activeStatus}
				onValueChange={(v) => {
					if (v === "pending" || v === "approved" || v === "spam" || v === "trash") {
						onStatusChange(v);
					}
				}}
				tools={
					<>
						<TableToolbarSearch
							size="base"
							placeholder={searchPlaceholder}
							aria-label={t`Search comments`}
							value={searchQuery}
							onChange={(e) => onSearchChange(e.target.value)}
						/>
						{Object.keys(collections).length > 1 && (
							<Select
								className={`${FILTER_CONTROL_CLASS} w-full sm:w-auto`}
								value={collectionFilter || ALL_COLLECTIONS}
								onValueChange={(v) =>
									onCollectionFilterChange(!v || v === ALL_COLLECTIONS ? "" : v)
								}
								items={collectionItems}
								aria-label={t`Filter by collection`}
							/>
						)}
					</>
				}
				tabs={[
					{
						value: "pending",
						className: STATUS_TAB_CLASS_NAME,
						render: STATUS_TAB_RENDER,
						label: (
							<span className={STATUS_TAB_LABEL_CLASS_NAME}>
								<ClockCountdown
									className={STATUS_TAB_ICON_CLASS_NAME}
									weight={activeStatus === "pending" ? "fill" : "regular"}
									aria-hidden="true"
								/>
								{t`Pending`}
								{counts.pending > 0 && <Badge variant="secondary">{counts.pending}</Badge>}
							</span>
						),
					},
					{
						value: "approved",
						className: STATUS_TAB_CLASS_NAME,
						render: STATUS_TAB_RENDER,
						label: (
							<span className={STATUS_TAB_LABEL_CLASS_NAME}>
								<CheckCircle
									className={STATUS_TAB_ICON_CLASS_NAME}
									weight={activeStatus === "approved" ? "fill" : "regular"}
									aria-hidden="true"
								/>
								{t`Approved`}
							</span>
						),
					},
					{
						value: "spam",
						className: STATUS_TAB_CLASS_NAME,
						render: STATUS_TAB_RENDER,
						label: (
							<span className={STATUS_TAB_LABEL_CLASS_NAME}>
								<ShieldWarning
									className={STATUS_TAB_ICON_CLASS_NAME}
									weight={activeStatus === "spam" ? "fill" : "regular"}
									aria-hidden="true"
								/>
								{t`Spam`}
								{counts.spam > 0 && <Badge variant="secondary">{counts.spam}</Badge>}
							</span>
						),
					},
					{
						value: "trash",
						className: STATUS_TAB_CLASS_NAME,
						render: STATUS_TAB_RENDER,
						label: (
							<span className={STATUS_TAB_LABEL_CLASS_NAME}>
								<Trash
									className={STATUS_TAB_ICON_CLASS_NAME}
									weight={activeStatus === "trash" ? "fill" : "regular"}
									aria-hidden="true"
								/>
								{t`Trash`}
								{counts.trash > 0 && <Badge variant="secondary">{counts.trash}</Badge>}
							</span>
						),
					},
				]}
			/>

			{/* Bulk action bar */}
			{selected.size > 0 && (
				<DataTableBulkBar selectedCount={selected.size} busy={bulkRunning} onClear={clearSelection}>
					{activeStatus !== "approved" && (
						<Button
							size="sm"
							variant="secondary"
							icon={<Check aria-hidden="true" />}
							disabled={isStatusPending}
							onClick={() => handleBulk("approve")}
						>
							{t`Approve`}
						</Button>
					)}
					{activeStatus !== "spam" && (
						<Button
							size="sm"
							variant="secondary"
							icon={<Warning aria-hidden="true" />}
							disabled={isStatusPending}
							onClick={() => handleBulk("spam")}
						>
							{t`Spam`}
						</Button>
					)}
					{activeStatus !== "trash" && (
						<Button
							size="sm"
							variant="secondary"
							icon={<Trash aria-hidden="true" />}
							disabled={isStatusPending}
							onClick={() => handleBulk("trash")}
						>
							{t`Trash`}
						</Button>
					)}
					{isAdmin && (
						<Button
							size="sm"
							variant="destructive"
							icon={<Trash aria-hidden="true" />}
							disabled={isStatusPending}
							onClick={() => {
								onBulkErrorReset();
								setBulkDeleteIds([...selected]);
								setBulkDeleteOpen(true);
							}}
						>
							{t`Delete`}
						</Button>
					)}
				</DataTableBulkBar>
			)}

			<div ref={trayRef} className="contents">
				<PagedDataTable
					label={t`Comments`}
					rows={comments}
					rowKey={(comment) => comment.id}
					columns={columns}
					card={(comment) => <CommentCard comment={comment} />}
					onRowOpen={setDetailComment}
					openLabel={(comment) => t`Open comment by ${comment.authorName}`}
					selectedKey={detailComment?.id}
					loading={isLoading}
					empty={
						<EmptyState
							status={activeStatus}
							hasFilters={Boolean(searchQuery || collectionFilter)}
						/>
					}
					toolbar={
						comments.length > 0 ? (
							<Checkbox
								checked={allOnPageSelected}
								onCheckedChange={toggleAll}
								label={t`Select all on this page`}
							/>
						) : undefined
					}
					pagination={pagination}
					fill
				/>
			</div>

			{/* Detail slide-over */}
			{detailComment && (
				<CommentDetail
					comment={detailComment}
					onClose={() => setDetailComment(null)}
					onStatusChange={(id, status) => {
						void onCommentStatusChange(id, status).then(clearSelection);
						setDetailComment(null);
					}}
					onDelete={(id) => {
						setDeleteId(id);
						onDeleteErrorReset();
						setDetailComment(null);
					}}
					isAdmin={isAdmin}
					isStatusPending={isStatusPending}
				/>
			)}

			{/* Delete confirmation */}
			<ConfirmDialog
				open={!!deleteId}
				onClose={() => {
					setDeleteId(null);
					onDeleteErrorReset();
				}}
				title={t`Delete Comment?`}
				description={t`This will permanently delete this comment. This action cannot be undone.`}
				confirmLabel={t`Delete`}
				pendingLabel={t`Deleting...`}
				isPending={isStatusPending}
				error={deleteError}
				onConfirm={() => {
					if (deleteId) {
						// On failure the dialog stays open and shows the error.
						void onCommentDelete(deleteId).then(
							() => setDeleteId(null),
							() => {},
						);
					}
				}}
			/>

			<ConfirmDialog
				open={bulkDeleteOpen}
				onClose={() => {
					setBulkDeleteOpen(false);
					onBulkErrorReset();
				}}
				title={t`Delete Permanently?`}
				description={plural(bulkDeleteIds.length, {
					one: "Permanently delete # comment? This cannot be undone.",
					other: "Permanently delete # comments? This cannot be undone.",
				})}
				confirmLabel={t`Delete`}
				pendingLabel={t`Deleting...`}
				isPending={isStatusPending}
				error={bulkError}
				onConfirm={() => {
					void runBulk(bulkDeleteIds, "delete").then(
						() => setBulkDeleteOpen(false),
						() => {},
					);
				}}
			/>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface CommentActionsProps {
	comment: AdminComment;
	isSelected: boolean;
	onToggle: () => void;
	onStatusChange: (id: string, status: CommentStatus) => void;
	onDelete: (id: string) => void;
	isAdmin: boolean;
	isStatusPending: boolean;
}

/** A row's selection checkbox, Approve and its menu. */
function CommentActions({
	comment,
	isSelected,
	onToggle,
	onStatusChange,
	onDelete,
	isAdmin,
	isStatusPending,
}: CommentActionsProps) {
	const { t } = useLingui();
	const author = comment.authorName;

	return (
		<div className="flex items-center justify-end gap-1">
			<Checkbox
				checked={isSelected}
				onCheckedChange={onToggle}
				aria-label={t`Select comment by ${author}`}
			/>
			{comment.status !== "approved" && (
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					aria-label={t`Approve`}
					onClick={() => onStatusChange(comment.id, "approved")}
					disabled={isStatusPending}
				>
					<Check className="h-4 w-4 text-kumo-success" aria-hidden="true" />
				</Button>
			)}
			<RowActionsMenu label={t`Actions for comment by ${author}`}>
				{comment.status !== "spam" && (
					<DropdownMenu.Item
						icon={<Warning className="size-4" aria-hidden="true" />}
						disabled={isStatusPending}
						onClick={() => onStatusChange(comment.id, "spam")}
					>
						{t`Mark as spam`}
					</DropdownMenu.Item>
				)}
				{comment.status !== "trash" && (
					<DropdownMenu.Item
						icon={<Trash className="size-4" aria-hidden="true" />}
						disabled={isStatusPending}
						onClick={() => onStatusChange(comment.id, "trash")}
					>
						{t`Trash`}
					</DropdownMenu.Item>
				)}
				{isAdmin && (
					<>
						<DropdownMenu.Separator />
						<DropdownMenu.Item
							variant="danger"
							icon={<Trash className="size-4" aria-hidden="true" />}
							disabled={isStatusPending}
							onClick={() => onDelete(comment.id)}
						>
							{t`Delete permanently`}
						</DropdownMenu.Item>
					</>
				)}
			</RowActionsMenu>
		</div>
	);
}

/** A comment as a card on narrow screens. */
function CommentCard({ comment }: { comment: AdminComment }) {
	const { i18n } = useLingui();
	const excerpt = comment.body.length > 120 ? comment.body.slice(0, 120) + "..." : comment.body;

	return (
		<div className="flex min-w-0 flex-col gap-1">
			<span dir="auto" className="min-w-0 font-medium wrap-anywhere">
				{comment.authorName}
			</span>
			<p dir="auto" className="line-clamp-2 text-sm text-kumo-subtle wrap-anywhere">
				{excerpt}
			</p>
			<p className="flex flex-wrap gap-x-2 text-xs text-kumo-subtle">
				<span className={cellCodeClassName}>{comment.collection}</span>
				<bdi>{formatDate(new Date(comment.createdAt), i18n.locale)}</bdi>
			</p>
		</div>
	);
}

function EmptyState({ status, hasFilters }: { status: CommentStatus; hasFilters: boolean }) {
	const { t } = useLingui();

	const messages: Record<CommentStatus, string> = {
		pending: t`No comments awaiting moderation.`,
		approved: t`No approved comments yet.`,
		spam: t`No spam comments.`,
		trash: t`Trash is empty.`,
	};

	return (
		<div className="py-10 text-center text-kumo-subtle">
			<ADMIN_NAV_ICONS.comments size={40} className="mx-auto mb-3 opacity-30" />
			<p className="text-base font-medium">
				{hasFilters ? t`No comments match your filters.` : messages[status]}
			</p>
			<p className="mt-1 text-sm">
				{hasFilters
					? t`Try a different search or collection filter.`
					: t`Comments with this status will appear here.`}
			</p>
		</div>
	);
}
