import { Checkbox, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import type { ContentItem } from "../../lib/api";
import {
	fetchRollbackPreview,
	rollBackToRevision,
	type RollbackPreview,
	type RollbackTarget,
} from "../../lib/api/rollback.js";
import { diffRevisions, restoresNothing } from "../../lib/revision-diff/index.js";
import type { ChangeItem } from "../../lib/revision-diff/types.js";
import { isolate } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { changeLabel } from "./change-labels.js";
import { revisionDate, useRevisionFormat } from "./revision-format.js";

const SHOWN_CHANGES = 8;

export interface RevisionRollbackDialogProps {
	open: boolean;
	onClose: () => void;
	target: RollbackTarget;
	/** Called with the entry as the rollback left it. */
	onRolledBack?: (item: ContentItem, published: boolean) => void | Promise<void>;
}

type Comparison =
	| { kind: "notLive" }
	| { kind: "same" }
	| { kind: "changes"; changes: readonly ChangeItem[] }
	| { kind: "failed" };

function compareWithLive(preview: RollbackPreview): Comparison {
	if (!preview.live) return { kind: "notLive" };
	const fields = preview.collection?.fields ?? {};
	try {
		if (restoresNothing(preview.revision.data, preview.live.data, fields)) return { kind: "same" };
		const diff = diffRevisions(preview.live.data, preview.revision.data, fields, {
			locale: preview.entry.locale ?? undefined,
			titleField:
				preview.collection?.titleField ?? (fields.title?.kind === "string" ? "title" : undefined),
		});
		return { kind: "changes", changes: diff.changes };
	} catch (error) {
		console.error("[revisions] Failed to compare a version with the live one:", error);
		return { kind: "failed" };
	}
}

/**
 * Confirms rolling an entry back to an earlier version: shows when it was saved, by whom, and how
 * it differs from what's live, then restores and publishes it, or restores it as the draft.
 */
export function RevisionRollbackDialog({
	open,
	onClose,
	target,
	onRolledBack,
}: RevisionRollbackDialogProps) {
	const { t, i18n } = useLingui();
	const format = useRevisionFormat();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [asDraft, setAsDraft] = React.useState(false);
	const headingId = React.useId();

	const preview = useQuery({
		queryKey: ["rollback-preview", target.siteId ?? null, target.revisionId],
		queryFn: () => fetchRollbackPreview(target),
		enabled: open,
		staleTime: 0,
	});
	const data = preview.data;
	const when = data ? isolate(format.when(revisionDate(data.revision.createdAt))) : "";
	const author = data ? isolate(format.author(data.revision.author)) : "";
	const comparison = React.useMemo(() => (data ? compareWithLive(data) : null), [data]);

	const rollback = useMutation({
		mutationFn: (publish: boolean) => rollBackToRevision(target, { publish }),
		onSuccess: async (item, publish) => {
			if (data) {
				const { collection, id } = data.entry;
				void queryClient.invalidateQueries({ queryKey: ["content", collection, id] });
				void queryClient.invalidateQueries({ queryKey: ["revisions", collection, id] });
			}
			void queryClient.invalidateQueries({ queryKey: ["multisite", "audit"] });
			await onRolledBack?.(item, publish);
			onClose();
			toastManager.add({
				title: publish ? t`Rolled back` : t`Version restored as a draft`,
				description: publish
					? t`The version from ${when} is live.`
					: t`The version from ${when} is now the draft. Publish when you're ready.`,
				variant: "success",
			});
		},
	});

	const resetRollback = rollback.reset;
	React.useEffect(() => {
		if (!open) return;
		resetRollback();
		setAsDraft(false);
	}, [open, resetRollback]);

	const publish = !asDraft;
	const changes = comparison?.kind === "changes" ? comparison.changes : [];
	const hidden = changes.length - SHOWN_CHANGES;

	return (
		<ConfirmDialog
			open={open}
			onClose={onClose}
			variant="primary"
			undoable
			title={t`Roll back to this version?`}
			description={
				data
					? publish
						? t`The version from ${when} by ${author} goes live now, replacing what's live. What's live now stays in Revisions.`
						: t`The version from ${when} by ${author} becomes the draft. The live site won't change until you publish.`
					: t`Loading the version…`
			}
			confirmLabel={publish ? t`Roll back and publish` : t`Restore as draft`}
			pendingLabel={publish ? t`Publishing…` : t`Restoring…`}
			confirmDisabled={!data}
			isPending={rollback.isPending}
			error={rollback.error ?? preview.error}
			onConfirm={() => rollback.mutate(publish)}
		>
			{preview.isLoading ? (
				<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
					<Loader size="sm" />
					<span>{t`Loading...`}</span>
				</div>
			) : null}
			{comparison ? (
				<section aria-labelledby={headingId} className="space-y-1.5">
					<h3 id={headingId} className="text-sm font-medium">
						{t`Compared with what's live now`}
					</h3>
					{comparison.kind === "notLive" ? (
						<p className="text-sm text-kumo-subtle">{t`Nothing from this entry is live now.`}</p>
					) : comparison.kind === "same" ? (
						<p className="text-sm text-kumo-subtle">{t`This version is what's live now.`}</p>
					) : comparison.kind === "failed" ? (
						<p className="text-sm text-kumo-subtle">{t`The differences couldn't be shown.`}</p>
					) : (
						<ul className="list-disc space-y-0.5 ps-5 text-sm">
							{changes.slice(0, SHOWN_CHANGES).map((change, index) => (
								<li key={index}>{changeLabel(i18n, change)}</li>
							))}
							{hidden > 0 ? (
								<li className="text-kumo-subtle">
									{plural(hidden, { one: "and # more change", other: "and # more changes" })}
								</li>
							) : null}
						</ul>
					)}
				</section>
			) : null}
			<Checkbox
				checked={asDraft}
				disabled={rollback.isPending || !data}
				onCheckedChange={(checked) => setAsDraft(checked === true)}
				label={t`Restore it as a draft instead`}
			/>
		</ConfirmDialog>
	);
}
