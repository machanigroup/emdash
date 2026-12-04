/**
 * Restore from a backup file: upload a file, review what it would change,
 * then restore it after typing the confirmation text.
 */

import { Badge, Banner, Button, Input } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { FileArrowUp } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	previewBackupRestore,
	restoreBackup,
	type RestoreBlocker,
	type RestoreCollectionChanges,
	type RestoreEntrySample,
	type RestorePreview,
} from "../../lib/api/backups.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { getMutationError } from "../DialogError.js";
import { SettingRow, SettingsSection } from "./SettingsLayout.js";

function useBlockerLabel() {
	const { t } = useLingui();
	return (blocker: RestoreBlocker): string => {
		const collection = blocker.collection ?? "";
		const detail = blocker.detail ?? "";
		switch (blocker.code) {
			case "collection_missing":
				return t`The site has no "${collection}" collection. Create it before restoring.`;
			case "field_missing":
				return t`The "${collection}" collection on the site is missing fields the backup uses: ${detail}`;
			case "newer_backup":
				return t`The backup was made by a newer version of EmDash. Update this site first.`;
			case "slug_conflict":
				return t`In "${collection}", an entry on the site and one in the backup both use the slug "${detail}".`;
			case "term_conflict":
				return t`A taxonomy term on the site and one in the backup both use ${detail}.`;
			case "too_many_fields":
				return t`The "${collection}" collection has too many fields to restore this way.`;
		}
	};
}

function SampleList({ label, items }: { label: string; items: RestoreEntrySample[] }) {
	if (items.length === 0) return null;
	return (
		<div className="grid gap-1">
			<div className="text-xs font-medium text-kumo-subtle">{label}</div>
			<ul className="grid gap-0.5 text-sm">
				{items.map((item) => (
					<li key={item.id} className="truncate">
						<bdi>{item.title ?? item.slug ?? item.id}</bdi>
						{item.locale ? <span className="ms-1 text-kumo-subtle">({item.locale})</span> : null}
					</li>
				))}
			</ul>
		</div>
	);
}

function CollectionChanges({ changes }: { changes: RestoreCollectionChanges }) {
	const { t } = useLingui();
	const hasChanges = changes.added + changes.changed + changes.removed > 0;
	return (
		<SettingRow>
			<div className="grid gap-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="font-mono text-sm">
						<bdi dir="ltr">{changes.collection}</bdi>
					</span>
					<div className="flex flex-wrap gap-2">
						<Badge variant="secondary">{t`${changes.added} added`}</Badge>
						<Badge variant="secondary">{t`${changes.changed} changed`}</Badge>
						<Badge variant={changes.removed > 0 ? "destructive" : "secondary"}>
							{t`${changes.removed} moved to trash`}
						</Badge>
					</div>
				</div>
				{hasChanges ? (
					<div className="grid gap-3 sm:grid-cols-3">
						<SampleList label={t`Added`} items={changes.samples.added} />
						<SampleList label={t`Changed`} items={changes.samples.changed} />
						<SampleList label={t`Moved to trash`} items={changes.samples.removed} />
					</div>
				) : (
					<p className="text-sm text-kumo-subtle">{t`No changes`}</p>
				)}
			</div>
		</SettingRow>
	);
}

export function RestoreBackupSection({
	storageAvailable,
	onRestored,
}: {
	storageAvailable: boolean;
	onRestored: (safetyBackup: string) => void;
}) {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const blockerLabel = useBlockerLabel();
	const fileInput = React.useRef<HTMLInputElement>(null);
	const [file, setFile] = React.useState<File | null>(null);
	const [confirmOpen, setConfirmOpen] = React.useState(false);
	const [typed, setTyped] = React.useState("");

	const previewMutation = useMutation({ mutationFn: previewBackupRestore });
	const restoreMutation = useMutation({
		mutationFn: ({ preview, confirm }: { preview: RestorePreview; confirm: string }) => {
			if (!file) throw new Error(t`Choose a backup file first`);
			return restoreBackup(file, preview.digest, confirm);
		},
		onSuccess: (result) => {
			setConfirmOpen(false);
			setFile(null);
			setTyped("");
			previewMutation.reset();
			void queryClient.invalidateQueries();
			onRestored(result.safetyBackup);
		},
	});

	const onFileChosen = (event: React.ChangeEvent<HTMLInputElement>) => {
		const chosen = event.target.files?.[0];
		event.target.value = "";
		if (!chosen) return;
		setFile(chosen);
		restoreMutation.reset();
		previewMutation.mutate(chosen);
	};

	const preview = previewMutation.data;
	const blocked = (preview?.blockers.length ?? 0) > 0;
	const nothingToDo =
		preview !== undefined &&
		preview.totals.added + preview.totals.changed + preview.totals.removed === 0 &&
		preview.terms.added + preview.terms.changed === 0;

	return (
		<SettingsSection
			title={t`Restore From a Backup File`}
			description={t`Upload a backup downloaded from this page to see what it would change, then restore it. Entries are added, overwritten, or moved to the trash so each collection matches the backup, along with their revisions, SEO fields, and taxonomy terms. Collections, menus, widgets, settings, media files, and users are not changed.`}
			actions={
				<>
					<input
						ref={fileInput}
						type="file"
						accept=".json,application/json"
						className="sr-only"
						tabIndex={-1}
						aria-hidden="true"
						onChange={onFileChosen}
					/>
					<Button
						type="button"
						variant="outline"
						icon={<FileArrowUp />}
						disabled={previewMutation.isPending}
						onClick={() => fileInput.current?.click()}
					>
						{previewMutation.isPending ? t`Reading backup...` : t`Choose backup file`}
					</Button>
				</>
			}
		>
			{!storageAvailable ? (
				<SettingRow>
					<p className="text-sm text-kumo-subtle">
						{t`A backup of the site is stored before every restore, so restoring needs a storage backend (R2, S3, or local storage).`}
					</p>
				</SettingRow>
			) : null}

			{storageAvailable && !preview && !previewMutation.error ? (
				<SettingRow>
					<p className="text-sm text-kumo-subtle">
						{previewMutation.isPending
							? t`Reading the backup file...`
							: t`No backup file chosen. Choose one to see what restoring it would change; nothing changes until you confirm.`}
					</p>
				</SettingRow>
			) : null}

			{previewMutation.error ? (
				<SettingRow>
					<Banner
						variant="error"
						title={t`The backup file could not be read`}
						description={getMutationError(previewMutation.error) || t`An error occurred`}
						role="alert"
					/>
				</SettingRow>
			) : null}

			{preview && file ? (
				<>
					<SettingRow>
						<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
							<div className="min-w-0 text-sm">
								<div className="break-all font-medium">
									<bdi>{file.name}</bdi>
								</div>
								<div className="text-kumo-subtle">
									{t`Backup from ${i18n.date(new Date(preview.generatedAt), {
										dateStyle: "medium",
										timeStyle: "short",
									})}`}
								</div>
								<div className="text-kumo-subtle">
									{plural(preview.totals.added, { one: "# entry added", other: "# entries added" })}
									{" · "}
									{plural(preview.totals.changed, {
										one: "# entry changed",
										other: "# entries changed",
									})}
									{" · "}
									{plural(preview.totals.removed, {
										one: "# entry moved to trash",
										other: "# entries moved to trash",
									})}
									{" · "}
									{plural(preview.terms.added + preview.terms.changed, {
										one: "# taxonomy term added or changed",
										other: "# taxonomy terms added or changed",
									})}
								</div>
							</div>
							<Button
								type="button"
								variant="destructive"
								className="shrink-0 self-end sm:self-center"
								disabled={!storageAvailable || blocked || nothingToDo}
								onClick={() => {
									restoreMutation.reset();
									setTyped("");
									setConfirmOpen(true);
								}}
							>
								{t`Restore backup`}
							</Button>
						</div>
					</SettingRow>
					{blocked ? (
						<SettingRow>
							<Banner
								variant="error"
								title={t`This backup can't be restored into this site`}
								description={
									<ul className="list-disc ps-5">
										{preview.blockers.map((blocker, index) => (
											<li key={index}>{blockerLabel(blocker)}</li>
										))}
									</ul>
								}
								role="alert"
							/>
						</SettingRow>
					) : null}
					{preview.collections.map((changes) => (
						<CollectionChanges key={changes.collection} changes={changes} />
					))}
					{preview.untouchedCollections.length > 0 ? (
						<SettingRow>
							<p className="text-sm text-kumo-subtle">
								{t`Not in the backup and left unchanged: ${preview.untouchedCollections.join(", ")}`}
							</p>
						</SettingRow>
					) : null}
				</>
			) : null}

			{preview ? (
				<ConfirmDialog
					open={confirmOpen}
					onClose={() => {
						setConfirmOpen(false);
						restoreMutation.reset();
					}}
					role="alertdialog"
					title={t`Restore this backup?`}
					description={t`The site's entries are overwritten to match the backup. A backup of the site as it is now is stored first, so you can undo this by restoring that one.`}
					confirmLabel={t`Restore`}
					pendingLabel={t`Restoring...`}
					confirmDisabled={typed.trim() !== preview.confirmation}
					isPending={restoreMutation.isPending}
					error={restoreMutation.error}
					onConfirm={() => restoreMutation.mutate({ preview, confirm: typed })}
				>
					<Input
						label={t`Type ${preview.confirmation} to confirm`}
						value={typed}
						autoComplete="off"
						onChange={(event) => setTyped(event.target.value)}
					/>
				</ConfirmDialog>
			) : null}
		</SettingsSection>
	);
}
