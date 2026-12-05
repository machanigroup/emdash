/**
 * One release: its entries, what each would change, and the actions that
 * preview, publish, schedule or revert them together.
 */

import { Badge, Banner, Button, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	ArrowSquareOut,
	CalendarBlank,
	PencilSimple,
	Plus,
	RocketLaunch,
	Trash,
	X,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import {
	addReleaseEntry,
	deleteRelease,
	fetchRelease,
	fetchReleasePreviewUrl,
	publishRelease,
	releaseQueryKey,
	RELEASES_QUERY_KEY,
	removeReleaseEntry,
	revertRelease,
	scheduleRelease,
	unscheduleRelease,
	type ReleaseDetail,
	type ReleaseEntry,
	type ReleaseProblem,
} from "../../lib/api/releases.js";
import { invalidateContentViews } from "../../lib/invalidate-content-views.js";
import { formatPublishingInstantWithZone } from "../../lib/publishing-datetime.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { ContentPickerModal } from "../ContentPickerModal.js";
import { getMutationError } from "../DialogError.js";
import { PublishingScheduleDialog } from "../PublishingDateTimeEditor.js";
import { ReviewStatusBadge } from "../review/EntryReviewBar.js";
import { ReleaseStatusBadge, useReleaseTiming } from "./release-display.js";
import { ReleaseFormDialog } from "./ReleaseFormDialog.js";

type Collections = Record<string, { label: string; labelSingular?: string }>;

type ConfirmAction = "publish" | "revert" | "delete" | null;

/** The problems the server reported for the release as a whole, by entry. */
function problemsFrom(error: unknown): ReleaseProblem[] {
	if (!error || typeof error !== "object" || !("details" in error)) return [];
	const details = (error as { details?: { problems?: unknown } }).details;
	return Array.isArray(details?.problems) ? (details.problems as ReleaseProblem[]) : [];
}

export function ReleasePanel({
	releaseId,
	canManage,
	collections,
	onClose,
	onDeleted,
}: {
	releaseId: string;
	canManage: boolean;
	collections: Collections;
	onClose: () => void;
	onDeleted: () => void;
}) {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [confirm, setConfirm] = React.useState<ConfirmAction>(null);
	const [editOpen, setEditOpen] = React.useState(false);
	const [scheduleOpen, setScheduleOpen] = React.useState(false);
	const [pickerOpen, setPickerOpen] = React.useState(false);
	const timing = useReleaseTiming();

	const detail = useQuery({
		queryKey: releaseQueryKey(releaseId),
		queryFn: () => fetchRelease(releaseId),
	});

	const refresh = async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: RELEASES_QUERY_KEY }),
			invalidateContentViews(queryClient),
		]);
	};
	const toastError = (title: string) => (error: unknown) =>
		toastManager.add({
			title,
			description: getMutationError(error) ?? undefined,
			variant: "error",
			timeout: 6000,
		});

	const publish = useMutation({
		mutationFn: () => publishRelease(releaseId),
		onSuccess: async () => {
			setConfirm(null);
			toastManager.add({ title: t`Release published`, variant: "success", timeout: 3000 });
			await refresh();
		},
		onSettled: () => void queryClient.invalidateQueries({ queryKey: releaseQueryKey(releaseId) }),
	});
	const revert = useMutation({
		mutationFn: () => revertRelease(releaseId),
		onSuccess: async () => {
			setConfirm(null);
			toastManager.add({ title: t`Release reverted`, variant: "success", timeout: 3000 });
			await refresh();
		},
	});
	const remove = useMutation({
		mutationFn: () => deleteRelease(releaseId),
		onSuccess: async () => {
			setConfirm(null);
			toastManager.add({ title: t`Release deleted`, variant: "success", timeout: 3000 });
			onDeleted();
			await queryClient.invalidateQueries({ queryKey: RELEASES_QUERY_KEY });
		},
	});
	const unschedule = useMutation({
		mutationFn: () => unscheduleRelease(releaseId),
		onSuccess: refresh,
		onError: toastError(t`Couldn't unschedule the release`),
	});
	const preview = useMutation({
		mutationFn: () => fetchReleasePreviewUrl(releaseId),
		onSuccess: ({ url }) => {
			window.open(url, "_blank", "noopener");
		},
		onError: toastError(t`Couldn't open the preview`),
	});
	const removeEntry = useMutation({
		mutationFn: (entry: ReleaseEntry) =>
			removeReleaseEntry(releaseId, { collection: entry.collection, entryId: entry.entryId }),
		onSuccess: refresh,
		onError: toastError(t`Couldn't remove the entry`),
	});
	const addEntries = useMutation({
		mutationFn: async (rows: Array<{ collection: string; id: string }>) => {
			for (const row of rows) {
				// oxlint-disable-next-line no-await-in-loop -- one entry at a time keeps the first refusal readable
				await addReleaseEntry(releaseId, { collection: row.collection, entryId: row.id });
			}
		},
		onSettled: refresh,
		onError: toastError(t`Couldn't add every entry`),
	});

	if (detail.isLoading) {
		return (
			<div role="status" className="flex items-center gap-2 p-6 text-sm text-kumo-subtle">
				<Loader size="sm" />
				<span>{t`Loading...`}</span>
			</div>
		);
	}
	if (detail.error || !detail.data) {
		return (
			<div className="p-6">
				<Banner
					variant="error"
					role="alert"
					title={t`Failed to load the release`}
					description={getMutationError(detail.error) ?? undefined}
				/>
				<Button className="mt-4" variant="secondary" onClick={onClose}>
					{t`Close`}
				</Button>
			</div>
		);
	}

	const release: ReleaseDetail = detail.data;
	const active = release.status === "open" || release.status === "scheduled";
	const actionProblems = problemsFrom(publish.error);
	const problemFor = (entry: ReleaseEntry) => [
		...entry.problems,
		...actionProblems.filter(
			(problem) =>
				problem.collection === entry.collection &&
				problem.entryId === entry.entryId &&
				!entry.problems.some((own) => own.code === problem.code),
		),
	];
	const blocked = release.entries.some((entry) => entry.problems.length > 0);
	const selectedIds = new Set(release.entries.map((entry) => entry.entryId));
	const collectionLabel = (slug: string) =>
		collections[slug]?.labelSingular ?? collections[slug]?.label ?? slug;

	return (
		<div className="flex flex-col gap-5 p-5">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<h2 className="text-lg font-semibold leading-tight wrap-anywhere" dir="auto">
						{release.name}
					</h2>
					<div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-kumo-subtle">
						<ReleaseStatusBadge status={release.status} />
						<span>{timing(release)}</span>
					</div>
				</div>
				<Button
					variant="ghost"
					shape="square"
					aria-label={t`Close release details`}
					onClick={onClose}
					icon={<X aria-hidden="true" />}
				/>
			</div>

			{release.description ? (
				<p className="text-sm whitespace-pre-line text-kumo-default" dir="auto">
					{release.description}
				</p>
			) : null}

			{release.lastError && active ? (
				<Banner
					variant="error"
					role="alert"
					title={t`The last attempt to publish didn't go through`}
					description={release.lastError.message}
				/>
			) : null}

			<div className="flex flex-wrap gap-2">
				<Button
					variant="secondary"
					icon={<ArrowSquareOut aria-hidden="true" className="rtl:-scale-x-100" />}
					loading={preview.isPending}
					onClick={() => preview.mutate()}
				>
					{t`Preview site`}
				</Button>
				{canManage && active ? (
					<>
						<Button
							variant="primary"
							icon={<RocketLaunch aria-hidden="true" />}
							disabled={release.entryCount === 0}
							onClick={() => {
								publish.reset();
								setConfirm("publish");
							}}
						>
							{t`Publish now`}
						</Button>
						{release.status === "scheduled" ? (
							<Button
								variant="secondary"
								loading={unschedule.isPending}
								onClick={() => unschedule.mutate()}
							>
								{t`Unschedule`}
							</Button>
						) : (
							<Button
								variant="secondary"
								icon={<CalendarBlank aria-hidden="true" />}
								disabled={release.entryCount === 0}
								onClick={() => setScheduleOpen(true)}
							>
								{t`Schedule`}
							</Button>
						)}
						<Button
							variant="ghost"
							icon={<PencilSimple aria-hidden="true" />}
							onClick={() => setEditOpen(true)}
						>
							{t`Edit`}
						</Button>
					</>
				) : null}
				{canManage && release.status === "published" ? (
					<Button
						variant="secondary-destructive"
						onClick={() => {
							revert.reset();
							setConfirm("revert");
						}}
					>
						{t`Revert release`}
					</Button>
				) : null}
				{canManage && release.status !== "published" && release.status !== "publishing" ? (
					<Button
						variant="ghost"
						icon={<Trash aria-hidden="true" />}
						onClick={() => {
							remove.reset();
							setConfirm("delete");
						}}
					>
						{t`Delete`}
					</Button>
				) : null}
			</div>

			<section aria-labelledby={`${release.id}-entries`} className="flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<h3 id={`${release.id}-entries`} className="text-sm font-semibold">
						{plural(release.entryCount, { one: "# entry", other: "# entries" })}
					</h3>
					{active ? (
						<Button
							variant="ghost"
							size="sm"
							icon={<Plus aria-hidden="true" />}
							loading={addEntries.isPending}
							onClick={() => setPickerOpen(true)}
						>
							{t`Add entries`}
						</Button>
					) : null}
				</div>
				{release.entries.length === 0 ? (
					<p className="rounded-lg border border-dashed border-kumo-line px-3 py-4 text-sm text-kumo-subtle">
						{t`No entries yet. Add entries here, or choose Add to release in an entry's editor.`}
					</p>
				) : (
					<ul className="divide-y divide-kumo-line overflow-hidden rounded-lg border border-kumo-line">
						{release.entries.map((entry) => {
							const problems = problemFor(entry);
							return (
								<li key={`${entry.collection}/${entry.entryId}`} className="flex gap-3 px-3 py-2.5">
									<div className="min-w-0 flex-1">
										<Link
											to="/content/$collection/$id"
											params={{ collection: entry.collection, id: entry.entryId }}
											search={entry.locale ? { locale: entry.locale } : {}}
											className="block truncate text-sm font-medium text-kumo-default hover:text-kumo-link"
											dir="auto"
										>
											{entry.title}
										</Link>
										<p className="text-xs text-kumo-subtle">
											{collectionLabel(entry.collection)}
											{" · "}
											<ChangeSummary entry={entry} active={active} />
										</p>
										{entry.editedBy?.name && entry.editedAt ? (
											<p className="text-xs text-kumo-subtle">
												{t`Edited by ${entry.editedBy.name} · ${formatPublishingInstantWithZone(entry.editedAt, i18n.locale)}`}
											</p>
										) : null}
										{entry.review && entry.review.required > 0 ? (
											<div className="mt-1 flex items-center gap-2">
												<ReviewStatusBadge status={entry.review.status} />
												<span className="text-xs tabular-nums text-kumo-subtle">
													{plural(entry.review.required, {
														one: `${entry.review.approvals} of # approval`,
														other: `${entry.review.approvals} of # approvals`,
													})}
												</span>
											</div>
										) : null}
										{problems.map((problem) => (
											<p key={problem.code} className="mt-1 text-xs text-kumo-danger" role="note">
												{problem.message}
											</p>
										))}
									</div>
									{active ? (
										<Button
											variant="ghost"
											size="sm"
											shape="square"
											aria-label={t`Remove ${entry.title} from the release`}
											icon={<X aria-hidden="true" />}
											disabled={removeEntry.isPending}
											onClick={() => removeEntry.mutate(entry)}
										/>
									) : null}
								</li>
							);
						})}
					</ul>
				)}
			</section>

			<ConfirmDialog
				open={confirm === "publish"}
				onClose={() => setConfirm(null)}
				title={t`Publish "${release.name}"?`}
				description={
					blocked
						? t`Some entries have problems. Publishing checks every entry first and publishes none if one can't go live.`
						: t`Every entry in the release goes live together. You can revert the release afterwards.`
				}
				confirmLabel={t`Publish now`}
				pendingLabel={t`Publishing...`}
				variant="primary"
				isPending={publish.isPending}
				error={publish.error}
				onConfirm={() => publish.mutate()}
				undoable
			/>
			<ConfirmDialog
				open={confirm === "revert"}
				onClose={() => setConfirm(null)}
				title={t`Revert "${release.name}"?`}
				description={t`Each entry goes back to the version that was live before the release. Entries the release published for the first time are unpublished.`}
				confirmLabel={t`Revert release`}
				pendingLabel={t`Reverting...`}
				isPending={revert.isPending}
				error={revert.error}
				onConfirm={() => revert.mutate()}
			/>
			<ConfirmDialog
				open={confirm === "delete"}
				onClose={() => setConfirm(null)}
				title={t`Delete "${release.name}"?`}
				description={t`The entries keep their drafts and can be published on their own.`}
				confirmLabel={t`Delete release`}
				pendingLabel={t`Deleting...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => remove.mutate()}
			/>
			<ReleaseFormDialog
				open={editOpen}
				release={release}
				onClose={() => setEditOpen(false)}
				onSaved={() => void refresh()}
			/>
			<PublishingScheduleDialog
				open={scheduleOpen}
				entryKey={release.id}
				scheduledAt={release.status === "scheduled" ? release.scheduledAt : null}
				isLive={false}
				description={t`Choose when every entry in the release goes live. Each entry is checked now and again at that time.`}
				onOpenChange={setScheduleOpen}
				onSchedule={async (scheduledAt) => {
					await scheduleRelease(release.id, scheduledAt);
					await refresh();
				}}
			/>
			<ContentPickerModal
				open={pickerOpen}
				onOpenChange={setPickerOpen}
				multiple
				selectedIds={selectedIds}
				title={t`Add entries to the release`}
				onConfirm={(rows) => addEntries.mutate(rows)}
			/>
		</div>
	);
}

function ChangeSummary({ entry, active }: { entry: ReleaseEntry; active: boolean }) {
	const { t } = useLingui();
	if (!active) {
		return entry.previousStatus && entry.previousStatus !== "published" ? (
			<span>{t`First published by this release`}</span>
		) : (
			<span>{t`Updated by this release`}</span>
		);
	}
	switch (entry.change.kind) {
		case "new":
			return <span>{t`New, not yet published`}</span>;
		case "changed":
			return <span>{t`Changes: ${entry.change.fields.join(", ")}`}</span>;
		case "unchanged":
			return <span>{t`No unpublished changes`}</span>;
		case "missing":
			return <Badge variant="warning">{t`Missing`}</Badge>;
	}
}
