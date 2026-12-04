/**
 * The review cycle on an entry: its review status, who has approved so far,
 * and Submit for review, Approve and Request changes.
 */

import { Badge, Button, InputArea, useKumoToastManager, type BadgeVariant } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	ArrowCounterClockwise,
	ChatCircleText,
	CheckCircle,
	CircleDashed,
	Hourglass,
	PaperPlaneTilt,
	SealCheck,
	type Icon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	approveEntry,
	entryReviewQueryKey,
	fetchEntryReview,
	requestChanges,
	REVIEW_QUEUE_QUERY_KEY,
	submitForReview,
	type EntryReview,
	type ReviewEntryRef,
	type ReviewStatus,
} from "../../lib/api/review.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { UserAvatar } from "../UserAvatar.js";

const REVIEW_REASON_MAX_LENGTH = 10_000;

const STATUS_VARIANTS: Record<ReviewStatus, BadgeVariant> = {
	draft: "neutral",
	in_review: "info",
	changes_requested: "warning",
	approved: "success",
	published: "success",
};

const STATUS_ICONS: Record<ReviewStatus, Icon> = {
	draft: CircleDashed,
	in_review: Hourglass,
	changes_requested: ArrowCounterClockwise,
	approved: SealCheck,
	published: CheckCircle,
};

/**
 * The entry's review, refetched whenever `rev` changes so an edit that resets
 * its approvals shows at once. Disabled for a new entry.
 */
export function useEntryReview(entry: ReviewEntryRef | null, rev: string | undefined) {
	return useQuery({
		queryKey: [...entryReviewQueryKey(entry ?? { collection: "", id: "" }), rev ?? null],
		queryFn: () => fetchEntryReview(entry!),
		enabled: entry !== null,
		retry: false,
		select: (data) => (isEntryReview(data) ? data : undefined),
	});
}

/** A server without the review routes answers with something else; treat that as reviews off. */
function isEntryReview(value: unknown): value is EntryReview {
	if (!value || typeof value !== "object") return false;
	const review = value as Partial<EntryReview>;
	return (
		typeof review.required === "number" &&
		typeof review.status === "string" &&
		Array.isArray(review.approvals) &&
		typeof review.can === "object" &&
		review.can !== null
	);
}

/** Whether the site's review rules keep this entry from being published or scheduled now. */
export function reviewBlocksPublishing(review: EntryReview | undefined): boolean {
	return Boolean(
		review && review.required > 0 && review.status !== "approved" && review.status !== "published",
	);
}

function useStatusLabel(status: ReviewStatus): string {
	const { t } = useLingui();
	switch (status) {
		case "draft":
			return t`Draft`;
		case "in_review":
			return t`In review`;
		case "changes_requested":
			return t`Changes requested`;
		case "approved":
			return t`Approved`;
		case "published":
			return t`Published`;
	}
}

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
	const label = useStatusLabel(status);
	const StatusIcon = STATUS_ICONS[status];
	return (
		<Badge variant={STATUS_VARIANTS[status]} className="gap-1.5">
			<StatusIcon className="h-3 w-3" aria-hidden="true" />
			{label}
		</Badge>
	);
}

export interface EntryReviewBarProps {
	entry: ReviewEntryRef;
	review: EntryReview;
	/** The entry's `_rev`, so an approval is refused if the draft changed since it was read. */
	rev?: string;
	/** Unsaved edits: the draft on screen isn't the one a reviewer would approve. */
	isDirty?: boolean;
	disabled?: boolean;
	onShowThread?: (threadId: string) => void;
}

export function EntryReviewBar({
	entry,
	review,
	rev,
	isDirty = false,
	disabled = false,
	onShowThread,
}: EntryReviewBarProps) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [changesOpen, setChangesOpen] = React.useState(false);
	const [reason, setReason] = React.useState("");

	const onReviewChanged = (next: EntryReview) => {
		queryClient.setQueryData([...entryReviewQueryKey(entry), rev ?? null], next);
		void queryClient.invalidateQueries({ queryKey: entryReviewQueryKey(entry) });
		void queryClient.invalidateQueries({ queryKey: REVIEW_QUEUE_QUERY_KEY });
	};
	const onError = (title: string) => (error: unknown) => {
		toastManager.add({
			title,
			description: error instanceof Error ? error.message : t`An error occurred`,
			variant: "error",
			timeout: 6000,
		});
	};

	const submit = useMutation({
		mutationFn: () => submitForReview(entry),
		onSuccess: (next) => {
			onReviewChanged(next);
			toastManager.add({ title: t`Submitted for review`, variant: "success", timeout: 3000 });
		},
		onError: onError(t`Couldn't submit for review`),
	});
	const approve = useMutation({
		mutationFn: () => approveEntry(entry, rev),
		onSuccess: (next) => {
			onReviewChanged(next);
			toastManager.add({ title: t`Approved`, variant: "success", timeout: 3000 });
		},
		onError: onError(t`Couldn't approve`),
	});
	const sendBack = useMutation({
		mutationFn: () => requestChanges(entry, reason.trim(), rev),
		onSuccess: (next) => {
			onReviewChanged(next);
			setChangesOpen(false);
			setReason("");
			void queryClient.invalidateQueries({
				queryKey: ["editorial-threads", entry.collection, entry.id],
			});
			toastManager.add({ title: t`Changes requested`, variant: "success", timeout: 3000 });
			if (next.threadId) onShowThread?.(next.threadId);
		},
	});

	if (review.required === 0 || review.status === "published") return null;

	const pending = submit.isPending || approve.isPending || sendBack.isPending;
	const approvedNames = review.approvals.map(
		(approval) => approval.approver?.name?.trim() || t`A former member`,
	);
	const approvalCount = review.approvals.length;
	const required = review.required;
	const progress = plural(required, {
		one: `${approvalCount} of # approval`,
		other: `${approvalCount} of # approvals`,
	});

	let hint: string | null = null;
	if (review.staleApprovals > 0 && review.status === "in_review") {
		hint = plural(review.staleApprovals, {
			one: "The draft changed after an approval, so that approval no longer counts.",
			other: "The draft changed after # approvals, so they no longer count.",
		});
	} else if (review.status === "in_review" && review.approveBlockedBy === "self_approval") {
		hint = t`You can't approve your own work on this site.`;
	} else if (review.status === "in_review" && review.approveBlockedBy === "already_approved") {
		hint = t`You approved this draft.`;
	} else if (review.status === "draft") {
		hint = plural(required, {
			one: "Publishing needs # approval. Submit the entry when it's ready.",
			other: "Publishing needs # approvals. Submit the entry when it's ready.",
		});
	} else if (review.status === "approved") {
		hint = t`Ready to publish.`;
	}

	return (
		<div
			data-emdash-review-bar=""
			className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-kumo-line bg-kumo-base px-3 py-2 sm:px-4"
		>
			<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
				<ReviewStatusBadge status={review.status} />
				{review.status !== "draft" && review.status !== "changes_requested" ? (
					<span className="text-sm tabular-nums text-kumo-subtle">{progress}</span>
				) : null}
				{approvalCount > 0 ? (
					<span className="flex min-w-0 items-center gap-1.5 text-sm text-kumo-subtle">
						<span className="flex -space-x-1.5 rtl:space-x-reverse" aria-hidden="true">
							{review.approvals.map((approval, index) =>
								approval.approver ? (
									<UserAvatar key={approval.approver.id} user={approval.approver} size={20} />
								) : (
									<span key={`former-${index}`} className="size-5 rounded-full bg-kumo-tint" />
								),
							)}
						</span>
						<span className="min-w-0">{t`Approved by ${approvedNames.join(", ")}`}</span>
					</span>
				) : null}
				{hint ? (
					<span className="basis-full text-xs text-kumo-subtle sm:basis-auto">{hint}</span>
				) : null}
				{review.status === "changes_requested" && review.threadId && onShowThread ? (
					<Button
						variant="ghost"
						size="sm"
						icon={<ChatCircleText aria-hidden="true" />}
						onClick={() => onShowThread(review.threadId!)}
					>
						{t`See what to change`}
					</Button>
				) : null}
			</div>
			<div className="flex flex-wrap items-center gap-2">
				{review.can.requestChanges ? (
					<ConfirmDialog
						open={changesOpen}
						onClose={() => setChangesOpen(false)}
						title={t`Request changes`}
						description={t`Tell the author what needs to change. Your note is posted as a comment on the entry and clears its approvals.`}
						confirmLabel={t`Send back`}
						pendingLabel={t`Sending...`}
						variant="primary"
						confirmDisabled={reason.trim().length === 0}
						isPending={sendBack.isPending}
						error={sendBack.error}
						onConfirm={() => sendBack.mutate()}
						trigger={
							<Button
								variant="secondary"
								size="sm"
								disabled={disabled || pending}
								onClick={() => setChangesOpen(true)}
							>
								{t`Request changes`}
							</Button>
						}
					>
						<InputArea
							label={t`What needs to change`}
							value={reason}
							rows={4}
							maxLength={REVIEW_REASON_MAX_LENGTH}
							onChange={(event) => setReason(event.target.value)}
						/>
					</ConfirmDialog>
				) : null}
				{review.can.approve ? (
					<Button
						variant="primary"
						size="sm"
						icon={<SealCheck aria-hidden="true" />}
						disabled={disabled || pending || isDirty}
						title={isDirty ? t`Save your changes before approving` : undefined}
						onClick={() => approve.mutate()}
					>
						{t`Approve`}
					</Button>
				) : null}
				{review.can.submit ? (
					<Button
						variant="primary"
						size="sm"
						icon={<PaperPlaneTilt aria-hidden="true" className="rtl:-scale-x-100" />}
						disabled={disabled || pending || isDirty}
						title={isDirty ? t`Save your changes before submitting` : undefined}
						onClick={() => submit.mutate()}
					>
						{review.status === "changes_requested" ? t`Resubmit for review` : t`Submit for review`}
					</Button>
				) : null}
			</div>
		</div>
	);
}
