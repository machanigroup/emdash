/**
 * In the content editor: the release that holds the entry's pending changes,
 * or a way to add them to one.
 */

import { Button, Select, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Package } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import {
	addReleaseEntry,
	entryReleaseQueryKey,
	fetchEntryRelease,
	fetchReleases,
	RELEASES_QUERY_KEY,
	removeReleaseEntry,
} from "../../lib/api/releases.js";
import { getMutationError } from "../DialogError.js";

export interface EntryReleaseRef {
	collection: string;
	id: string;
}

/** The release holding the entry's pending changes; publishing alone is off while one does. */
export function useEntryRelease(entry: EntryReleaseRef | null) {
	return useQuery({
		queryKey: entryReleaseQueryKey(entry?.collection ?? "", entry?.id ?? ""),
		queryFn: () => fetchEntryRelease(entry!.collection, entry!.id),
		enabled: entry !== null,
		retry: false,
		select: (data) => data.release,
	});
}

export function EntryReleaseBar({
	entry,
	release,
	hasPendingChanges,
	scheduled,
	disabled = false,
}: {
	entry: EntryReleaseRef;
	release: { id: string; name: string } | null | undefined;
	/** Whether the entry has anything unpublished a release could carry. */
	hasPendingChanges: boolean;
	/** Scheduled on its own, which a release can't take over. */
	scheduled: boolean;
	disabled?: boolean;
}) {
	const open = useQuery({
		queryKey: [...RELEASES_QUERY_KEY, "list", "active", "picker"],
		queryFn: () => fetchReleases({ status: "active", limit: 50, offset: 0 }),
		enabled: !release && hasPendingChanges && !scheduled,
		retry: false,
	});
	const options = (open.data?.items ?? []).filter(
		(item) => item.status === "open" || item.status === "scheduled",
	);
	if (!release && (!hasPendingChanges || scheduled || options.length === 0)) return null;
	return (
		<ReleaseBar entry={entry} release={release ?? null} options={options} disabled={disabled} />
	);
}

function ReleaseBar({
	entry,
	release,
	options,
	disabled,
}: {
	entry: EntryReleaseRef;
	release: { id: string; name: string } | null;
	options: Array<{ id: string; name: string }>;
	disabled: boolean;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [choice, setChoice] = React.useState<string | null>(null);

	const refresh = () =>
		Promise.all([
			queryClient.invalidateQueries({ queryKey: entryReleaseQueryKey(entry.collection, entry.id) }),
			queryClient.invalidateQueries({ queryKey: RELEASES_QUERY_KEY }),
		]);
	const onError = (title: string) => (error: unknown) =>
		toastManager.add({
			title,
			description: getMutationError(error) ?? undefined,
			variant: "error",
			timeout: 6000,
		});
	const add = useMutation({
		mutationFn: (releaseId: string) =>
			addReleaseEntry(releaseId, { collection: entry.collection, entryId: entry.id }),
		onSuccess: async () => {
			setChoice(null);
			toastManager.add({ title: t`Added to the release`, variant: "success", timeout: 3000 });
			await refresh();
		},
		onError: onError(t`Couldn't add the entry to the release`),
	});
	const remove = useMutation({
		mutationFn: (releaseId: string) =>
			removeReleaseEntry(releaseId, { collection: entry.collection, entryId: entry.id }),
		onSuccess: refresh,
		onError: onError(t`Couldn't remove the entry from the release`),
	});

	if (release) {
		return (
			<div
				data-emdash-release-bar=""
				className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-kumo-line bg-kumo-base px-3 py-2 sm:px-4"
			>
				<Package className="size-4 shrink-0 text-kumo-subtle" aria-hidden="true" />
				<p className="min-w-0 flex-1 text-sm">
					{t`Part of the release "${release.name}". These changes publish with the release.`}
				</p>
				<div className="flex flex-wrap items-center gap-2">
					<Link
						to="/releases"
						search={{ release: release.id }}
						className="text-sm font-medium text-kumo-link hover:underline"
					>
						{t`Open release`}
					</Link>
					<Button
						variant="ghost"
						size="sm"
						disabled={disabled || remove.isPending}
						onClick={() => remove.mutate(release.id)}
					>
						{t`Remove from release`}
					</Button>
				</div>
			</div>
		);
	}

	const items = Object.fromEntries(options.map((option) => [option.id, option.name]));
	return (
		<div
			data-emdash-release-bar=""
			className="flex flex-wrap items-end gap-x-3 gap-y-2 border-b border-kumo-line bg-kumo-base px-3 py-2 sm:px-4"
		>
			<Select
				className="min-w-56"
				label={t`Add to release`}
				placeholder={t`Choose a release`}
				value={choice}
				items={items}
				onValueChange={(value) => setChoice(value === null ? null : String(value))}
				disabled={disabled || add.isPending}
			>
				{options.map((option) => (
					<Select.Option key={option.id} value={option.id}>
						{option.name}
					</Select.Option>
				))}
			</Select>
			<Button
				variant="secondary"
				disabled={disabled || !choice || add.isPending}
				loading={add.isPending}
				onClick={() => choice && add.mutate(choice)}
			>
				{t`Add`}
			</Button>
		</div>
	);
}
