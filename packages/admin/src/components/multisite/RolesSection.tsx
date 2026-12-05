/**
 * The custom roles of an organization: roles its Admins define per collection
 * and action, such as "Careers editor", and give to members or teams on one
 * site or the whole organization.
 */

import {
	Button,
	Input,
	InputArea,
	LayerDialog,
	Pagination,
	Select,
	Checkbox,
} from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { IdentificationBadge, Pencil, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	assignCustomRole,
	type CollectionAction,
	createCustomRole,
	type CustomRole,
	type CustomRoleAssignment,
	type CustomRoleGrant,
	deleteCustomRole,
	fetchOrganizationCollections,
	type MediaAccess,
	type OrganizationDetail,
	type SettingsAccess,
	unassignCustomRole,
	updateCustomRole,
} from "../../lib/api";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { SettingRow, SettingsSection } from "../settings/SettingsLayout.js";
import { slugFromName } from "./slug.js";

const ALL_COLLECTIONS = "*";
const PAGE_SIZE = 10;
const WHOLE_ORG = "";
const NO_ONE = "";

const ACTIONS: Array<{ id: CollectionAction; label: MessageDescriptor }> = [
	{ id: "view", label: msg`View` },
	{ id: "create", label: msg`Create` },
	{ id: "edit", label: msg`Edit` },
	{ id: "publish", label: msg`Publish` },
	{ id: "delete", label: msg`Delete` },
	{ id: "approve", label: msg`Approve` },
];

interface Preset {
	id: string;
	label: MessageDescriptor;
	actions: CollectionAction[];
	media: MediaAccess;
	settings: SettingsAccess;
}

/** Starting points that mirror the built-in roles, applied to every collection. */
const PRESETS: Preset[] = [
	{ id: "viewer", label: msg`Viewer`, actions: ["view"], media: "none", settings: "none" },
	{
		id: "contributor",
		label: msg`Contributor`,
		actions: ["view", "create"],
		media: "upload",
		settings: "none",
	},
	{
		id: "reviewer",
		label: msg`Reviewer`,
		actions: ["view", "approve"],
		media: "none",
		settings: "none",
	},
	{
		id: "editor",
		label: msg`Editor`,
		actions: ["view", "create", "edit", "publish", "delete", "approve"],
		media: "manage",
		settings: "view",
	},
];

type GrantMap = Record<string, ReadonlySet<CollectionAction>>;

function toGrantMap(grants: readonly CustomRoleGrant[]): GrantMap {
	return Object.fromEntries(grants.map((grant) => [grant.collection, new Set(grant.actions)]));
}

function fromGrantMap(map: GrantMap): CustomRoleGrant[] {
	return Object.entries(map)
		.filter(([, actions]) => actions.size > 0)
		.map(([collection, actions]) => ({
			collection,
			actions: ACTIONS.map((action) => action.id).filter((id) => actions.has(id)),
		}));
}

export function RolesSection({ org }: { org: OrganizationDetail }) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const roles = org.roles ?? [];
	const [page, setPage] = React.useState(1);
	const [editing, setEditing] = React.useState<CustomRole | "new" | null>(null);
	const [holdersOf, setHoldersOf] = React.useState<string | null>(null);
	const [deleting, setDeleting] = React.useState<CustomRole | null>(null);
	const deleteMutation = useMutation({
		mutationFn: (role: CustomRole) => deleteCustomRole(org.id, role.id),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			setDeleting(null);
		},
	});
	const pageCount = Math.max(1, Math.ceil(roles.length / PAGE_SIZE));
	const currentPage = Math.min(page, pageCount);
	const shown = roles.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
	const openRole = roles.find((role) => role.id === holdersOf) ?? null;

	return (
		<SettingsSection
			title={t`Roles`}
			description={t`Custom roles grant actions per collection, such as editing and publishing Careers only. Built-in roles stay the default.`}
			actions={
				org.canManageMembers ? (
					<Button icon={<Plus />} onClick={() => setEditing("new")}>
						{t`Create role`}
					</Button>
				) : undefined
			}
		>
			{shown.length > 0 ? (
				shown.map((role) => (
					<SettingRow key={role.id}>
						<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
							<div className="min-w-0">
								<div className="truncate text-sm font-medium">{role.name}</div>
								<div className="truncate text-sm text-kumo-subtle">
									<RoleSummary role={role} />
								</div>
							</div>
							{org.canManageMembers && (
								<div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
									<Button
										variant="secondary"
										size="sm"
										icon={<IdentificationBadge aria-hidden="true" />}
										onClick={() => setHoldersOf(role.id)}
									>
										{t`Holders`}
									</Button>
									<Button
										variant="ghost"
										shape="square"
										aria-label={t`Edit ${role.name}`}
										onClick={() => setEditing(role)}
									>
										<Pencil className="size-4" />
									</Button>
									<Button
										variant="ghost"
										shape="square"
										aria-label={t`Delete ${role.name}`}
										onClick={() => {
											deleteMutation.reset();
											setDeleting(role);
										}}
									>
										<Trash className="size-4 text-kumo-danger" />
									</Button>
								</div>
							)}
						</div>
					</SettingRow>
				))
			) : (
				<SettingRow className="py-8 text-center text-sm text-kumo-subtle">
					{org.canManageMembers
						? t`No custom roles yet. Create one to limit people to some collections.`
						: t`No custom roles yet.`}
				</SettingRow>
			)}
			{roles.length > PAGE_SIZE && (
				<SettingRow>
					<Pagination
						page={currentPage}
						setPage={setPage}
						perPage={PAGE_SIZE}
						totalCount={roles.length}
						className="flex-wrap gap-y-3"
						labels={{
							navigation: t`Roles pages`,
							firstPage: t`First page`,
							previousPage: t`Previous page`,
							nextPage: t`Next page`,
							lastPage: t`Last page`,
							pageNumber: t`Page number`,
						}}
					>
						<Pagination.Info>
							{({ pageShowingRange, totalCount }) => (
								<span role="status">{t`Showing ${pageShowingRange} of ${totalCount ?? 0}`}</span>
							)}
						</Pagination.Info>
						<Pagination.Controls className="rtl:[&_svg]:-scale-x-100" />
					</Pagination>
				</SettingRow>
			)}
			{org.canManageMembers && (
				<>
					<RoleDialog org={org} role={editing} onClose={() => setEditing(null)} />
					<RoleHoldersDialog org={org} role={openRole} onClose={() => setHoldersOf(null)} />
					<ConfirmDialog
						open={deleting !== null}
						onClose={() => setDeleting(null)}
						title={t`Delete role?`}
						description={t`${deleting?.name ?? ""} is deleted. The people and teams who held it go back to their built-in role on their next request.`}
						confirmLabel={t`Delete`}
						pendingLabel={t`Deleting...`}
						isPending={deleteMutation.isPending}
						error={deleteMutation.error}
						onConfirm={() => deleting && deleteMutation.mutate(deleting)}
					/>
				</>
			)}
		</SettingsSection>
	);
}

function RoleSummary({ role }: { role: CustomRole }) {
	const { t } = useLingui();
	const collections = role.grants.length;
	const holders = role.assignments.length;
	return (
		<>
			<span>
				{role.grants.some((grant) => grant.collection === ALL_COLLECTIONS)
					? t`Every collection`
					: plural(collections, { one: "# collection", other: "# collections" })}
			</span>
			<span aria-hidden="true"> · </span>
			<span>
				{holders > 0
					? plural(holders, { one: "Given # time", other: "Given # times" })
					: t`Not given to anyone`}
			</span>
		</>
	);
}

/** Creates a custom role (role is "new") or changes one: a form, with a row of actions per collection. */
function RoleDialog({
	org,
	role,
	onClose,
}: {
	org: OrganizationDetail;
	role: CustomRole | "new" | null;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const formId = React.useId();
	const open = role !== null;
	const existing = role === "new" ? null : role;
	const [name, setName] = React.useState("");
	const [slug, setSlug] = React.useState("");
	const [slugEdited, setSlugEdited] = React.useState(false);
	const [description, setDescription] = React.useState("");
	const [grants, setGrants] = React.useState<GrantMap>({});
	const [media, setMedia] = React.useState<MediaAccess>("none");
	const [settings, setSettings] = React.useState<SettingsAccess>("none");
	const collections = useQuery({
		queryKey: ["multisite", "org-collections", org.id],
		queryFn: () => fetchOrganizationCollections(org.id),
		enabled: open,
	});
	const mutation = useMutation({
		mutationFn: () => {
			const input = {
				name: name.trim(),
				slug,
				description: description.trim() || null,
				grants: fromGrantMap(grants),
				media,
				settings,
			};
			return existing
				? updateCustomRole(org.id, existing.id, input)
				: createCustomRole(org.id, input);
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			onClose();
		},
	});
	React.useEffect(() => {
		if (!open) return;
		setName(existing?.name ?? "");
		setSlug(existing?.slug ?? "");
		setSlugEdited(existing !== null);
		setDescription(existing?.description ?? "");
		setGrants(toGrantMap(existing?.grants ?? []));
		setMedia(existing?.media ?? "none");
		setSettings(existing?.settings ?? "none");
		mutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open, existing?.id]);

	const toggle = (collection: string, action: CollectionAction, checked: boolean) =>
		setGrants((current) => {
			const actions = new Set(current[collection] ?? []);
			if (checked) {
				actions.add(action);
				if (action !== "view") actions.add("view");
			} else {
				actions.delete(action);
				if (action === "view") actions.clear();
			}
			return { ...current, [collection]: actions };
		});
	const applyPreset = (presetId: string) => {
		const preset = PRESETS.find((candidate) => candidate.id === presetId);
		if (!preset) return;
		setGrants({ [ALL_COLLECTIONS]: new Set(preset.actions) });
		setMedia(preset.media);
		setSettings(preset.settings);
	};

	const rows = [
		{ slug: ALL_COLLECTIONS, label: t`All collections` },
		...(collections.data ?? []).map((collection) => ({
			slug: collection.slug,
			label: collection.label,
		})),
	];
	const ready = Boolean(name.trim() && slug);
	const mediaItems: Record<MediaAccess, string> = {
		none: t`None`,
		upload: t`Upload, and edit their own files`,
		manage: t`Manage every file`,
	};
	const settingsItems: Record<SettingsAccess, string> = {
		none: t`None`,
		view: t`View`,
	};
	const presetItems: Record<string, string> = Object.fromEntries([
		["", t`Choose a preset`],
		...PRESETS.map((preset) => [preset.id, t(preset.label)]),
	]);

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content size="xl">
				<LayerDialog.Title>{existing ? t`Edit role` : t`Create role`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`Choose what the role can do in each collection. Every action includes viewing the collection. Changes apply on each holder's next request.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid gap-4"
						aria-label={t`Role`}
						onSubmit={(event) => {
							event.preventDefault();
							if (ready && !mutation.isPending) mutation.mutate();
						}}
					>
						<div className="grid gap-4 sm:grid-cols-2">
							<Input
								label={t`Name`}
								value={name}
								required
								placeholder={t`Careers editor`}
								onChange={(event) => {
									setName(event.target.value);
									if (!slugEdited) setSlug(slugFromName(event.target.value));
								}}
							/>
							<Input
								dir="ltr"
								label={t`Slug`}
								description={t`Lowercase letters, numbers and hyphens, unique in ${org.name}.`}
								value={slug}
								required
								onChange={(event) => {
									setSlugEdited(true);
									setSlug(event.target.value);
								}}
							/>
						</div>
						<InputArea
							label={t`Description`}
							value={description}
							rows={2}
							placeholder={t`Optional. Who the role is for.`}
							onChange={(event) => setDescription(event.target.value)}
						/>
						<Select
							label={t`Start from`}
							value=""
							onValueChange={(next) => next && applyPreset(String(next))}
							items={presetItems}
						>
							<Select.Option value="">{t`Choose a preset`}</Select.Option>
							{PRESETS.map((preset) => (
								<Select.Option key={preset.id} value={preset.id}>
									{t(preset.label)}
								</Select.Option>
							))}
						</Select>
						<fieldset className="grid gap-2">
							<legend className="mb-1.5 text-sm font-medium">{t`Collections`}</legend>
							<div className="overflow-x-auto rounded-md border border-kumo-line">
								<table className="w-full text-sm">
									<thead>
										<tr className="border-b border-kumo-line text-kumo-subtle">
											<th scope="col" className="px-3 py-2 text-start font-medium">
												{t`Collection`}
											</th>
											{ACTIONS.map((action) => (
												<th
													key={action.id}
													scope="col"
													className="px-2 py-2 text-center font-medium"
												>
													{t(action.label)}
												</th>
											))}
										</tr>
									</thead>
									<tbody>
										{rows.map((row) => (
											<tr key={row.slug} className="border-b border-kumo-line last:border-b-0">
												<th scope="row" className="px-3 py-2 text-start font-normal">
													{row.label}
												</th>
												{ACTIONS.map((action) => {
													const actionLabel = t(action.label);
													return (
														<td key={action.id} className="px-2 py-2 text-center">
															<div className="flex justify-center">
																<Checkbox
																	aria-label={t`${actionLabel} in ${row.label}`}
																	checked={grants[row.slug]?.has(action.id) ?? false}
																	onCheckedChange={(checked) =>
																		toggle(row.slug, action.id, checked === true)
																	}
																/>
															</div>
														</td>
													);
												})}
											</tr>
										))}
									</tbody>
								</table>
							</div>
							<p className="text-sm text-kumo-subtle">
								{collections.isLoading
									? t`Loading the collections of ${org.name}...`
									: t`All collections includes collections added later.`}
							</p>
						</fieldset>
						<div className="grid gap-4 sm:grid-cols-2">
							<Select
								label={t`Media`}
								value={media}
								onValueChange={(next) => next && setMedia(next)}
								items={mediaItems}
							>
								{(Object.keys(mediaItems) as MediaAccess[]).map((value) => (
									<Select.Option key={value} value={value}>
										{mediaItems[value]}
									</Select.Option>
								))}
							</Select>
							<Select
								label={t`Settings`}
								value={settings}
								onValueChange={(next) => next && setSettings(next)}
								items={settingsItems}
							>
								{(Object.keys(settingsItems) as SettingsAccess[]).map((value) => (
									<Select.Option key={value} value={value}>
										{settingsItems[value]}
									</Select.Option>
								))}
							</Select>
						</div>
						<DialogError message={getMutationError(mutation.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={!ready || mutation.isPending}>
						{mutation.isPending ? t`Saving...` : existing ? t`Save` : t`Create role`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

/** Who holds a role and where, with controls to give it to members or teams and take it back. */
function RoleHoldersDialog({
	org,
	role,
	onClose,
}: {
	org: OrganizationDetail;
	role: CustomRole | null;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const formId = React.useId();
	const [holder, setHolder] = React.useState(NO_ONE);
	const [where, setWhere] = React.useState(WHOLE_ORG);
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["multisite"] });
	const add = useMutation({
		mutationFn: () => {
			const [kind, id] = holder.split(":");
			return assignCustomRole(org.id, role!.id, {
				siteId: where === WHOLE_ORG ? null : where,
				...(kind === "team" ? { teamId: id } : { userId: id }),
			});
		},
		onSuccess: async () => {
			await refresh();
			setHolder(NO_ONE);
		},
	});
	const remove = useMutation({
		mutationFn: (assignmentId: string) => unassignCustomRole(org.id, role!.id, assignmentId),
		onSuccess: () => void refresh(),
	});
	React.useEffect(() => {
		if (!role) return;
		setHolder(NO_ONE);
		setWhere(WHOLE_ORG);
		add.reset();
		remove.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when another role opens
	}, [role?.id]);

	const memberName = (userId: string) => {
		const member = org.members.find((candidate) => candidate.userId === userId);
		return member?.name || member?.email || userId;
	};
	const teamName = (teamId: string) =>
		org.teams?.find((team) => team.id === teamId)?.name ?? teamId;
	const siteName = (siteId: string | null) =>
		siteId === null
			? t`All of ${org.name}`
			: (org.sites.find((site) => site.id === siteId)?.name ?? siteId);
	const holderLabel = (assignment: CustomRoleAssignment) =>
		assignment.teamId
			? t`Team ${teamName(assignment.teamId)}`
			: memberName(assignment.userId ?? "");

	const holderItems: Record<string, string> = Object.fromEntries([
		[NO_ONE, t`Choose a member or team`],
		...org.members.map((member) => [`user:${member.userId}`, memberName(member.userId)]),
		...(org.teams ?? []).map((team) => [`team:${team.id}`, t`Team ${team.name}`]),
	]);
	const whereItems: Record<string, string> = Object.fromEntries([
		[WHOLE_ORG, t`All of ${org.name}`],
		...org.sites.map((site) => [site.id, site.name]),
	]);

	return (
		<LayerDialog.Root open={role !== null} onOpenChange={(next) => !next && onClose()}>
			<LayerDialog.Content>
				<LayerDialog.Title>{role ? t`Holders of ${role.name}` : t`Holders`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`A role given on one site comes before the person's built-in role there. Organization Admins keep full access.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-4">
						{role && role.assignments.length > 0 ? (
							<ul aria-label={t`Role holders`} className="grid gap-1">
								{role.assignments.map((assignment) => {
									const label = holderLabel(assignment);
									return (
										<li
											key={assignment.id}
											className="flex items-center justify-between gap-3 py-1.5"
										>
											<div className="min-w-0">
												<div className="truncate text-sm font-medium">{label}</div>
												<div className="truncate text-sm text-kumo-subtle">
													{siteName(assignment.siteId)}
												</div>
											</div>
											<Button
												variant="ghost"
												shape="square"
												aria-label={t`Take the role back from ${label}`}
												disabled={remove.isPending}
												onClick={() => remove.mutate(assignment.id)}
											>
												<Trash className="size-4 text-kumo-danger" />
											</Button>
										</li>
									);
								})}
							</ul>
						) : (
							<p className="text-sm text-kumo-subtle">{t`No one holds this role yet.`}</p>
						)}
						<form
							id={formId}
							noValidate
							className="grid gap-3 sm:grid-cols-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (holder !== NO_ONE && !add.isPending) add.mutate();
							}}
						>
							<Select
								label={t`Give to`}
								value={holder}
								onValueChange={(next) => setHolder(next === null ? NO_ONE : String(next))}
								items={holderItems}
							>
								{Object.entries(holderItems).map(([value, label]) => (
									<Select.Option key={value} value={value}>
										{label}
									</Select.Option>
								))}
							</Select>
							<Select
								label={t`Where`}
								value={where}
								onValueChange={(next) => setWhere(next === null ? WHOLE_ORG : String(next))}
								items={whereItems}
							>
								{Object.entries(whereItems).map(([value, label]) => (
									<Select.Option key={value} value={value}>
										{label}
									</Select.Option>
								))}
							</Select>
						</form>
						<DialogError message={getMutationError(add.error ?? remove.error)} />
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Done`}>
					<LayerDialog.Action
						type="submit"
						form={formId}
						disabled={holder === NO_ONE || add.isPending}
					>
						{add.isPending ? t`Giving...` : t`Give role`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
