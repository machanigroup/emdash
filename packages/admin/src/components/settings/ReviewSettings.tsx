/**
 * Review rules for this site: how many approvals publishing needs, who may
 * approve, and whether people may approve their own work.
 */

import { Banner, Checkbox, Loader, Select, Switch, useKumoToastManager } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { fetchManifest } from "../../lib/api";
import {
	fetchReviewSettings,
	updateReviewSettings,
	type ReviewSettings as ReviewSettingsData,
} from "../../lib/api/review.js";
import { fetchUsers } from "../../lib/api/users.js";
import { SaveButton } from "../SaveButton.js";
import { RoleBadge } from "../users/RoleBadge.js";
import { useRolesConfig } from "../users/useRolesConfig.js";
import { SettingRow, SettingsFrame, SettingsSection } from "./SettingsLayout.js";

const REVIEW_SETTINGS_QUERY_KEY = ["settings", "review"] as const;
const MAX_REQUIRED_APPROVALS = 5;
const CONTRIBUTOR_ROLE = 20;

function toggle(list: readonly string[], value: string, on: boolean): string[] {
	return on ? [...new Set([...list, value])] : list.filter((entry) => entry !== value);
}

function serialize(settings: ReviewSettingsData): string {
	const reviewers = Object.fromEntries(
		Object.entries(settings.collectionReviewers)
			.filter(([, ids]) => ids.length > 0)
			.map(([collection, ids]) => [collection, ids.toSorted()])
			.toSorted(([a], [b]) => String(a).localeCompare(String(b))),
	);
	return JSON.stringify({
		...settings,
		approverRoles: settings.approverRoles.toSorted((a, b) => a - b),
		collectionReviewers: reviewers,
	});
}

export function ReviewSettings() {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const { roles } = useRolesConfig();
	// The collections whose reviewer list is open. A closed one renders no list, so nothing
	// hidden inside a closed <details> is laid out (or measured) under the visible rows.
	const [openCollections, setOpenCollections] = React.useState<ReadonlySet<string>>(
		() => new Set(),
	);

	const { data, isLoading, error } = useQuery({
		queryKey: REVIEW_SETTINGS_QUERY_KEY,
		queryFn: fetchReviewSettings,
	});
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const { data: people } = useQuery({
		queryKey: ["users", "reviewers"],
		queryFn: () => fetchUsers({ limit: 100 }),
	});

	const [draft, setDraft] = React.useState<ReviewSettingsData | null>(null);
	React.useEffect(() => {
		if (data) setDraft(data.settings);
	}, [data]);

	const saveMutation = useMutation({
		mutationFn: updateReviewSettings,
		onSuccess: (result) => {
			queryClient.setQueryData(REVIEW_SETTINGS_QUERY_KEY, result);
			void queryClient.invalidateQueries({ queryKey: ["review"] });
			void queryClient.invalidateQueries({ queryKey: ["reviews"] });
			toastManager.add({ title: t`Review settings saved`, variant: "success", timeout: 3000 });
		},
		onError: (mutationError) => {
			toastManager.add({
				title: t`Failed to save review settings`,
				description: mutationError instanceof Error ? mutationError.message : t`An error occurred`,
				variant: "error",
				timeout: 5000,
			});
		},
	});

	const title = t`Reviews`;
	const description = t`Decide how many people must approve an entry before it can be published or scheduled on this site.`;

	if (isLoading || (!draft && !error)) {
		return (
			<SettingsFrame title={title} description={description}>
				<div
					className="flex items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-4 py-4 text-sm text-kumo-subtle"
					role="status"
				>
					<Loader size="sm" />
					<span>{t`Loading settings...`}</span>
				</div>
			</SettingsFrame>
		);
	}

	if (!draft || !data) {
		return (
			<SettingsFrame title={title} description={description}>
				<Banner
					variant="error"
					title={t`An error occurred`}
					description={error instanceof Error ? error.message : t`An error occurred`}
					role="alert"
				/>
			</SettingsFrame>
		);
	}

	const isDirty = serialize(draft) !== serialize(data.settings);
	const update = (changes: Partial<ReviewSettingsData>) => setDraft({ ...draft, ...changes });
	const enabled = draft.requiredApprovals > 0;
	const approverRoles = roles.filter((role) => role.value >= CONTRIBUTOR_ROLE);
	const reviewers = (people?.items ?? []).filter(
		(person) => !person.disabled && person.role >= CONTRIBUTOR_ROLE,
	);
	const collections = Object.entries(manifest?.collections ?? {});
	const approvalItems = Object.fromEntries(
		Array.from({ length: MAX_REQUIRED_APPROVALS + 1 }, (_, count) => [
			String(count),
			count === 0
				? t`None: publish without review`
				: plural(count, { one: "# approval", other: "# approvals" }),
		]),
	);

	const handleSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		saveMutation.mutate(draft);
	};

	return (
		<SettingsFrame
			title={title}
			description={description}
			actions={
				<SaveButton
					type="submit"
					form="review-settings-form"
					isDirty={isDirty}
					isSaving={saveMutation.isPending}
				/>
			}
		>
			<form id="review-settings-form" onSubmit={handleSubmit} className="grid gap-8">
				<SettingsSection
					title={t`Approvals`}
					description={t`Approvals count for the draft that was reviewed. Any edit after an approval means the draft needs approving again.`}
				>
					<SettingRow>
						<Select
							label={t`Approvals needed to publish`}
							className="w-full sm:w-72"
							value={String(draft.requiredApprovals)}
							onValueChange={(value) => update({ requiredApprovals: Number(value ?? 0) })}
							items={approvalItems}
						/>
					</SettingRow>
					<SettingRow>
						<Switch
							label={t`Let people approve their own work`}
							checked={draft.allowSelfApproval}
							disabled={!enabled}
							onCheckedChange={(checked) => update({ allowSelfApproval: checked })}
						/>
						<p className="mt-1.5 text-sm text-kumo-subtle">
							{t`When off, the entry's author and whoever submitted it can't approve it.`}
						</p>
					</SettingRow>
				</SettingsSection>

				<SettingsSection
					title={t`Who can approve`}
					description={t`People with these roles can approve entries in any collection that doesn't name its own reviewers.`}
				>
					<SettingRow className="grid gap-3 sm:grid-cols-2">
						{approverRoles.map((role) => (
							<Checkbox
								key={role.value}
								label={role.label}
								disabled={!enabled}
								checked={draft.approverRoles.includes(role.value)}
								onCheckedChange={(checked) =>
									update({
										approverRoles: checked
											? [...new Set([...draft.approverRoles, role.value])]
											: draft.approverRoles.filter((value) => value !== role.value),
									})
								}
							/>
						))}
					</SettingRow>
				</SettingsSection>

				<SettingsSection
					title={t`Named reviewers`}
					description={t`Name the reviewers of a collection to let only them approve its entries. Leave a collection empty to use the roles above.`}
				>
					{collections.length === 0 ? (
						<SettingRow>
							<p className="text-sm text-kumo-subtle">{t`No collections yet.`}</p>
						</SettingRow>
					) : (
						collections.map(([slug, collection]) => {
							const named = draft.collectionReviewers[slug] ?? [];
							const label = collection.label;
							const isOpen = openCollections.has(slug);
							return (
								<SettingRow key={slug}>
									<details
										className="group"
										open={isOpen}
										onToggle={(event) => {
											const open = event.currentTarget.open;
											setOpenCollections((previous) => {
												if (previous.has(slug) === open) return previous;
												const next = new Set(previous);
												if (open) next.add(slug);
												else next.delete(slug);
												return next;
											});
										}}
									>
										<summary className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
											<span>{label}</span>
											<span className="text-kumo-subtle font-normal">
												{named.length === 0
													? t`Roles above`
													: plural(named.length, { one: "# reviewer", other: "# reviewers" })}
											</span>
										</summary>
										{isOpen && (
											<div className="mt-3 grid gap-2 sm:grid-cols-2">
												{reviewers.map((person) => (
													<Checkbox
														key={person.id}
														disabled={!enabled}
														checked={named.includes(person.id)}
														label={
															<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
																<span className="min-w-0 wrap-anywhere">
																	{person.name?.trim() || person.email}
																</span>
																<RoleBadge role={person.role} />
															</span>
														}
														onCheckedChange={(checked) =>
															update({
																collectionReviewers: {
																	...draft.collectionReviewers,
																	[slug]: toggle(named, person.id, checked === true),
																},
															})
														}
													/>
												))}
											</div>
										)}
									</details>
								</SettingRow>
							);
						})
					)}
				</SettingsSection>

				<div className="flex justify-end">
					<SaveButton
						type="submit"
						isDirty={isDirty}
						isSaving={saveMutation.isPending}
						announce={false}
					/>
				</div>
			</form>
		</SettingsFrame>
	);
}

export default ReviewSettings;
