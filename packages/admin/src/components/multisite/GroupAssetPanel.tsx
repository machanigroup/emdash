/**
 * One Group library asset: its details as a form, where it's used on each
 * site, and replacing or deleting it.
 */

import {
	Badge,
	Banner,
	Button,
	Checkbox,
	Input,
	InputArea,
	Select,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ArrowsClockwise, Trash, X } from "@phosphor-icons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as React from "react";

import {
	deleteGroupMedia,
	fetchGroupMediaUsage,
	replaceGroupMediaFile,
	updateGroupMedia,
	type BrandRole,
	type GroupMediaItem,
} from "../../lib/api/group-media.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { getMutationError } from "../DialogError.js";
import { parseTags, useBrandRoleLabels } from "./group-library-labels.js";

const NONE = "__none";

interface Draft {
	alt: string;
	caption: string;
	photographer: string;
	credit: string;
	licence: string;
	licenceExpiresAt: string;
	orgId: string;
	brandRole: string;
	tags: string;
	allowedOrgIds: string[];
}

function toDraft(item: GroupMediaItem): Draft {
	return {
		alt: item.alt ?? "",
		caption: item.caption ?? "",
		photographer: item.photographer ?? "",
		credit: item.credit ?? "",
		licence: item.licence ?? "",
		licenceExpiresAt: item.licenceExpiresAt ?? "",
		orgId: item.orgId ?? NONE,
		brandRole: item.brandRole ?? NONE,
		tags: item.tags.join(", "),
		allowedOrgIds: item.allowedOrgIds,
	};
}

export function GroupAssetPanel({
	item,
	orgs,
	configured,
	onClose,
	onChanged,
	onDeleted,
}: {
	item: GroupMediaItem;
	orgs: Array<{ id: string; name: string }>;
	configured: boolean;
	onClose: () => void;
	onChanged: () => void;
	onDeleted: () => void;
}) {
	const { t } = useLingui();
	const toast = useKumoToastManager();
	const roleLabels = useBrandRoleLabels();
	const [draft, setDraft] = React.useState(() => toDraft(item));
	const [replaceFile, setReplaceFile] = React.useState<File | null>(null);
	const [confirmDelete, setConfirmDelete] = React.useState(false);
	const replaceInputRef = React.useRef<HTMLInputElement>(null);
	const formId = React.useId();
	const usageQuery = useQuery({
		queryKey: ["group-media", "usage", item.id],
		queryFn: () => fetchGroupMediaUsage(item.id),
	});
	const usage = usageQuery.data;
	const inUse = (usage?.total ?? 0) > 0;
	const update = (changes: Partial<Draft>) => setDraft((current) => ({ ...current, ...changes }));

	const save = useMutation({
		mutationFn: () =>
			updateGroupMedia(item.id, {
				alt: draft.alt,
				caption: draft.caption,
				photographer: draft.photographer,
				credit: draft.credit,
				licence: draft.licence,
				licenceExpiresAt: draft.licenceExpiresAt || null,
				orgId: draft.orgId === NONE ? null : draft.orgId,
				brandRole: draft.brandRole === NONE ? null : (draft.brandRole as BrandRole),
				tags: parseTags(draft.tags),
				allowedOrgIds: draft.allowedOrgIds,
			}),
		onSuccess: () => {
			toast.add({ title: t`Asset saved`, variant: "success", timeout: 3000 });
			onChanged();
		},
	});
	const replace = useMutation({
		mutationFn: (file: File) => replaceGroupMediaFile(item.id, file),
		onSuccess: () => {
			setReplaceFile(null);
			toast.add({
				title: t`File replaced everywhere it's used`,
				variant: "success",
				timeout: 3000,
			});
			onChanged();
		},
	});
	const remove = useMutation({
		mutationFn: () => deleteGroupMedia(item.id),
		onSuccess: () => {
			setConfirmDelete(false);
			toast.add({ title: t`Asset deleted`, variant: "success", timeout: 3000 });
			onDeleted();
		},
	});

	const orgItems: Record<string, string> = { [NONE]: t`Group-wide` };
	for (const org of orgs) orgItems[org.id] = org.name;
	const roleItems: Record<string, string> = { [NONE]: t`Not in a brand kit`, ...roleLabels };
	const usageSummary = usage?.sites
		.map((site) => {
			const siteName = site.siteName;
			return plural(site.entries.length, {
				one: `${siteName}: # entry`,
				other: `${siteName}: # entries`,
			});
		})
		.join(", ");

	return (
		<div className="grid gap-4 p-4" data-testid="group-asset-panel">
			<div className="flex items-start justify-between gap-2">
				<h2 className="min-w-0 truncate text-base font-semibold" dir="auto">
					{item.filename}
				</h2>
				<Button
					size="sm"
					variant="ghost"
					shape="square"
					icon={<X />}
					aria-label={t`Close details`}
					onClick={onClose}
				/>
			</div>
			{item.mimeType.startsWith("image/") && (
				<img
					src={item.url}
					alt=""
					className="emdash-media-transparency-grid max-h-48 w-full rounded-lg object-contain ring ring-kumo-line"
				/>
			)}
			<p className="text-sm text-kumo-subtle" dir="ltr">
				{[item.mimeType, item.width && item.height ? `${item.width} × ${item.height}` : null]
					.filter(Boolean)
					.join(" · ")}
			</p>
			{item.expired && <Badge variant="warning">{t`Licence expired`}</Badge>}

			<form
				id={formId}
				className="grid gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					save.mutate();
				}}
			>
				<InputArea
					label={t`Alt text`}
					rows={2}
					value={draft.alt}
					onChange={(event) => update({ alt: event.target.value })}
				/>
				<Input
					label={t`Caption`}
					value={draft.caption}
					onChange={(event) => update({ caption: event.target.value })}
				/>
				<Input
					label={t`Photographer`}
					value={draft.photographer}
					onChange={(event) => update({ photographer: event.target.value })}
				/>
				<Input
					label={t`Credit`}
					value={draft.credit}
					onChange={(event) => update({ credit: event.target.value })}
				/>
				<Input
					label={t`Licence`}
					placeholder={t`For example, Royalty-free, Getty Images`}
					value={draft.licence}
					onChange={(event) => update({ licence: event.target.value })}
				/>
				<Input
					type="date"
					label={t`Licence ends`}
					value={draft.licenceExpiresAt}
					onChange={(event) => update({ licenceExpiresAt: event.target.value })}
				/>
				<Input
					label={t`Tags`}
					description={t`Separate tags with commas.`}
					value={draft.tags}
					onChange={(event) => update({ tags: event.target.value })}
				/>
				<Select
					className="w-full min-w-0"
					label={t`Folder`}
					value={draft.orgId}
					items={orgItems}
					onValueChange={(value) => update({ orgId: value === null ? NONE : String(value) })}
				>
					{Object.entries(orgItems).map(([value, label]) => (
						<Select.Option key={value} value={value}>
							{label}
						</Select.Option>
					))}
				</Select>
				<Select
					className="w-full min-w-0"
					label={t`Brand kit`}
					value={draft.brandRole}
					items={roleItems}
					onValueChange={(value) => update({ brandRole: value === null ? NONE : String(value) })}
				>
					{Object.entries(roleItems).map(([value, label]) => (
						<Select.Option key={value} value={value}>
							{label}
						</Select.Option>
					))}
				</Select>
				<fieldset className="grid gap-2">
					<legend className="text-sm font-medium">{t`Companies that may use it`}</legend>
					<p className="text-sm text-kumo-subtle">{t`Leave all unticked to let every company use it.`}</p>
					{orgs.map((org) => (
						<Checkbox
							key={org.id}
							label={org.name}
							checked={draft.allowedOrgIds.includes(org.id)}
							onCheckedChange={(checked) =>
								update({
									allowedOrgIds: checked
										? [...draft.allowedOrgIds, org.id]
										: draft.allowedOrgIds.filter((id) => id !== org.id),
								})
							}
						/>
					))}
				</fieldset>
				{save.error && (
					<Banner
						variant="error"
						role="alert"
						title={t`Failed to save the asset`}
						description={getMutationError(save.error) ?? undefined}
					/>
				)}
				<div className="flex justify-end">
					<Button type="submit" loading={save.isPending}>
						{t`Save`}
					</Button>
				</div>
			</form>

			<section
				className="grid gap-2 border-t border-kumo-line pt-4"
				aria-labelledby={`${formId}-usage`}
			>
				<h3 id={`${formId}-usage`} className="text-sm font-semibold">
					{t`Where it's used`}
				</h3>
				{usageQuery.isLoading ? (
					<p className="text-sm text-kumo-subtle">{t`Checking every site...`}</p>
				) : inUse ? (
					<>
						<p className="text-sm" data-testid="group-asset-usage">{t`Used on ${usageSummary}`}</p>
						<ul className="grid gap-1 text-sm text-kumo-subtle">
							{usage!.sites.flatMap((site) =>
								site.entries.map((entry) => (
									<li
										key={`${site.siteId}:${entry.collection}:${entry.contentId}`}
										className="truncate"
									>
										{site.siteName} · {entry.title ?? entry.contentId}
									</li>
								)),
							)}
						</ul>
					</>
				) : (
					<p className="text-sm text-kumo-subtle">{t`Not used on any site.`}</p>
				)}
			</section>

			<section className="grid gap-2 border-t border-kumo-line pt-4">
				<div className="flex flex-wrap gap-2">
					<Button
						variant="secondary"
						icon={<ArrowsClockwise />}
						disabled={!configured}
						onClick={() => replaceInputRef.current?.click()}
					>
						{t`Replace file`}
					</Button>
					<Button
						variant="secondary-destructive"
						icon={<Trash />}
						disabled={inUse || usageQuery.isLoading}
						onClick={() => setConfirmDelete(true)}
					>
						{t`Delete`}
					</Button>
				</div>
				{inUse && (
					<p className="text-sm text-kumo-subtle">{t`It can't be deleted while a site uses it.`}</p>
				)}
				<input
					ref={replaceInputRef}
					type="file"
					className="sr-only"
					tabIndex={-1}
					aria-hidden="true"
					accept={item.mimeType}
					onChange={(event) => {
						const file = event.target.files?.[0] ?? null;
						event.target.value = "";
						if (file) setReplaceFile(file);
					}}
				/>
			</section>

			<ConfirmDialog
				open={replaceFile !== null}
				onClose={() => {
					if (!replace.isPending) setReplaceFile(null);
				}}
				title={t`Replace this file everywhere?`}
				description={
					inUse
						? t`Every use shows the new file straight away, on ${usageSummary}. The URL stays the same, so caches may show the old file for a short while.`
						: t`No site uses this asset yet. The URL stays the same.`
				}
				confirmLabel={t`Replace file`}
				pendingLabel={t`Replacing...`}
				isPending={replace.isPending}
				error={replace.error}
				onConfirm={() => {
					if (replaceFile) replace.mutate(replaceFile);
				}}
			/>
			<ConfirmDialog
				open={confirmDelete}
				onClose={() => {
					if (!remove.isPending) setConfirmDelete(false);
				}}
				title={t`Delete this asset?`}
				description={t`The file is removed from the Group library and its storage. No site uses it.`}
				confirmLabel={t`Delete`}
				pendingLabel={t`Deleting...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => remove.mutate()}
			/>
		</div>
	);
}
