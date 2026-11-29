import { Checkbox, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { restoreRevision, type ContentItem, type RevisionListItem } from "../../lib/api";
import { useRoomOperations } from "../../lib/co-editing/operations.js";
import { invalidateContentViews } from "../../lib/invalidate-content-views.js";
import { isolate } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { getMutationError } from "../DialogError.js";
import { revisionDate, useRevisionFormat } from "./revision-format.js";

export interface RevisionRestoreDialogProps {
	open: boolean;
	onClose: () => void;
	collection: string;
	entryId: string;
	revision: RevisionListItem;
	/** The entry has a draft, which the restored version replaces. */
	hasDraft: boolean;
	/** The entry is scheduled, so the restored version publishes on its own at that time. */
	scheduled: boolean;
	/** The editor holds edits that restoring would replace. */
	isDirty: boolean;
	/** The user may publish the entry, so the restored version can go live straight away. */
	canPublish?: boolean;
	/** The server restored the version and the editor is loading it. */
	restorePending: boolean;
	onRestoreStart: (restoredItem: ContentItem) => void;
	onRestoreFailed: () => void;
	/** Closes the view when nothing reloads the editor. */
	onRestoreSettled: () => void;
	/** Reloads the editor with the restored draft. */
	onRevisionRestored?: (item: ContentItem) => void | Promise<void>;
}

export function RevisionRestoreDialog({
	open,
	onClose,
	collection,
	entryId,
	revision,
	hasDraft,
	scheduled,
	isDirty,
	canPublish = false,
	restorePending,
	onRestoreStart,
	onRestoreFailed,
	onRestoreSettled,
	onRevisionRestored,
}: RevisionRestoreDialogProps) {
	const [publishNow, setPublishNow] = React.useState(false);
	const publish = canPublish && publishNow;
	const { t } = useLingui();
	const format = useRevisionFormat();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const operations = useRoomOperations();
	const when = isolate(format.when(revisionDate(revision.createdAt)));
	// In a room everyone's edits are saved before the restore, so what it can lose is typing that
	// lands while it runs.
	const warning = operations.inRoom
		? t`Anything typed into the changed fields during the restore will be lost.`
		: isDirty
			? t`Your unsaved changes will be lost.`
			: null;
	const shownRef = React.useRef(false);
	React.useEffect(() => {
		shownRef.current = open;
		return () => {
			shownRef.current = false;
		};
	}, [open]);

	const restore = useMutation({
		mutationFn: async (request: { revisionId: string; publish: boolean }) => {
			await operations.prepare();
			return restoreRevision(request.revisionId, { publish: request.publish });
		},
		onSuccess: async (restoredItem, request) => {
			onRestoreStart(restoredItem);
			void invalidateContentViews(queryClient, { collection, id: entryId });
			void queryClient.invalidateQueries({ queryKey: ["content", collection, entryId] });
			void queryClient.invalidateQueries({ queryKey: ["revisions", collection, entryId] });
			if (onRevisionRestored) {
				try {
					await onRevisionRestored(restoredItem);
				} catch (error) {
					onRestoreFailed();
					throw error;
				}
			} else {
				onRestoreSettled();
			}
			onClose();
			toastManager.add({
				title: request.publish ? t`Version restored and published` : t`Version restored`,
				description: request.publish
					? t`The version from ${when} is live.`
					: scheduled
						? t`The version from ${when} is now your draft. It goes live at the scheduled time.`
						: t`The version from ${when} is now your draft. Publish when you're ready.`,
				variant: "success",
			});
		},
		onError: (error) => {
			// The dialog shows the error itself while it is open.
			if (shownRef.current) return;
			toastManager.add({
				title: t`Restore failed`,
				description: getMutationError(error) ?? undefined,
				variant: "error",
			});
		},
	});

	const resetRestore = restore.reset;
	React.useEffect(() => {
		if (!open) return;
		resetRestore();
		setPublishNow(false);
	}, [open, resetRestore]);

	return (
		<ConfirmDialog
			open={open}
			onClose={onClose}
			variant="primary"
			undoable={operations.inRoom || !isDirty}
			title={t`Restore this version?`}
			description={
				<>
					{publish
						? hasDraft
							? t`The version from ${when} goes live now and replaces your draft. Your current draft stays in Revisions.`
							: t`The version from ${when} goes live now.`
						: hasDraft
							? scheduled
								? t`Your draft will be replaced with the version from ${when}. Your current draft stays in Revisions, and the restored version goes live at the scheduled time.`
								: t`Your draft will be replaced with the version from ${when}. Your current draft stays in Revisions, and the live site won't change until you publish.`
							: scheduled
								? t`The version from ${when} becomes your draft and goes live at the scheduled time.`
								: t`The version from ${when} becomes your draft. The live site won't change until you publish.`}
					{warning && (
						<>
							{" "}
							<span className="mt-2 block font-medium text-kumo-default">{warning}</span>
						</>
					)}
				</>
			}
			confirmLabel={publish ? t`Restore and publish` : t`Restore`}
			pendingLabel={publish ? t`Publishing…` : t`Restoring…`}
			isPending={restore.isPending || restorePending}
			error={restore.error}
			onConfirm={() => restore.mutate({ revisionId: revision.id, publish })}
		>
			{canPublish && (
				<Checkbox
					checked={publishNow}
					disabled={restore.isPending || restorePending}
					onCheckedChange={(checked) => setPublishNow(checked === true)}
					label={t`Publish it straight away, replacing what's live now`}
				/>
			)}
		</ConfirmDialog>
	);
}
