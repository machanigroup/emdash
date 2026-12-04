/**
 * The teams of an organization: groups of its members, such as Marketing or
 * Legal, that reviews and mentions can name instead of each person.
 */

import { Button, Input, LayerDialog, Select } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Pencil, Plus, Trash, UsersThree } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	addTeamMember,
	createTeam,
	deleteTeam,
	removeTeamMember,
	updateTeam,
	type OrganizationDetail,
	type OrganizationMember,
	type OrganizationTeam,
} from "../../lib/api";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { SettingRow, SettingsSection } from "../settings/SettingsLayout.js";
import { slugFromName } from "./slug.js";

const NO_ONE = "";

function memberLabel(member: OrganizationMember | undefined, userId: string): string {
	return member?.name || member?.email || userId;
}

export function TeamsSection({ org }: { org: OrganizationDetail }) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const teams = org.teams ?? [];
	const members = new Map(org.members.map((member) => [member.userId, member]));
	const [editing, setEditing] = React.useState<OrganizationTeam | "new" | null>(null);
	const [membersOf, setMembersOf] = React.useState<string | null>(null);
	const [deleting, setDeleting] = React.useState<OrganizationTeam | null>(null);
	const deleteMutation = useMutation({
		mutationFn: (team: OrganizationTeam) => deleteTeam(org.id, team.id),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			setDeleting(null);
		},
	});
	const openTeam = teams.find((team) => team.id === membersOf) ?? null;

	return (
		<SettingsSection
			title={t`Teams`}
			description={t`Groups of members, such as Marketing or Legal. A person can be in several teams.`}
			actions={
				org.canManageMembers ? (
					<Button icon={<Plus />} onClick={() => setEditing("new")}>
						{t`Create team`}
					</Button>
				) : undefined
			}
		>
			{teams.length > 0 ? (
				teams.map((team) => {
					const names = team.memberIds.map((userId) => memberLabel(members.get(userId), userId));
					return (
						<SettingRow key={team.id}>
							<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
								<div className="min-w-0">
									<div className="flex min-w-0 items-center gap-2 text-sm font-medium">
										<span className="truncate">{team.name}</span>
										<bdi dir="ltr" className="shrink-0 font-normal text-kumo-subtle">
											@{team.slug}
										</bdi>
									</div>
									<div className="truncate text-sm text-kumo-subtle">
										{names.length > 0 ? (
											<>
												<span>{plural(names.length, { one: "# member", other: "# members" })}</span>
												<span aria-hidden="true"> · </span>
												<span>{names.join(", ")}</span>
											</>
										) : (
											t`No members yet`
										)}
									</div>
								</div>
								{org.canManageMembers && (
									<div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
										<Button
											variant="secondary"
											size="sm"
											icon={<UsersThree aria-hidden="true" />}
											onClick={() => setMembersOf(team.id)}
										>
											{t`Members`}
										</Button>
										<Button
											variant="ghost"
											shape="square"
											aria-label={t`Edit ${team.name}`}
											onClick={() => setEditing(team)}
										>
											<Pencil className="size-4" />
										</Button>
										<Button
											variant="ghost"
											shape="square"
											aria-label={t`Delete ${team.name}`}
											onClick={() => {
												deleteMutation.reset();
												setDeleting(team);
											}}
										>
											<Trash className="size-4 text-kumo-danger" />
										</Button>
									</div>
								)}
							</div>
						</SettingRow>
					);
				})
			) : (
				<SettingRow className="py-8 text-center text-sm text-kumo-subtle">
					{org.canManageMembers
						? t`No teams yet. Create one to group people who review or work together.`
						: t`No teams yet.`}
				</SettingRow>
			)}
			{org.canManageMembers && (
				<>
					<TeamDialog org={org} team={editing} onClose={() => setEditing(null)} />
					<TeamMembersDialog org={org} team={openTeam} onClose={() => setMembersOf(null)} />
					<ConfirmDialog
						open={deleting !== null}
						onClose={() => setDeleting(null)}
						title={t`Delete team?`}
						description={t`${deleting?.name ?? ""} is deleted. Its members stay in ${org.name}.`}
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

/** Creates a team (`team` is "new") or renames one. */
function TeamDialog({
	org,
	team,
	onClose,
}: {
	org: OrganizationDetail;
	team: OrganizationTeam | "new" | null;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const formId = React.useId();
	const open = team !== null;
	const existing = team === "new" ? null : team;
	const [name, setName] = React.useState("");
	const [slug, setSlug] = React.useState("");
	const [slugEdited, setSlugEdited] = React.useState(false);
	const mutation = useMutation({
		mutationFn: () =>
			existing
				? updateTeam(org.id, existing.id, {
						...(name.trim() !== existing.name ? { name: name.trim() } : {}),
						...(slug !== existing.slug ? { slug } : {}),
					})
				: createTeam(org.id, { name: name.trim(), slug }),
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
		mutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open, existing?.id]);

	const changed = existing ? name.trim() !== existing.name || slug !== existing.slug : true;
	const ready = Boolean(name.trim() && slug) && changed;

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{existing ? t`Edit team` : t`Create team`}</LayerDialog.Title>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (ready && !mutation.isPending) mutation.mutate();
						}}
					>
						<Input
							label={t`Name`}
							value={name}
							required
							placeholder={t`Brand`}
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
						<DialogError message={getMutationError(mutation.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={!ready || mutation.isPending}>
						{mutation.isPending ? t`Saving...` : existing ? t`Save` : t`Create team`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

/** Who is in a team, with controls to add members of the organization and take people out. */
function TeamMembersDialog({
	org,
	team,
	onClose,
}: {
	org: OrganizationDetail;
	team: OrganizationTeam | null;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const [candidate, setCandidate] = React.useState(NO_ONE);
	const formId = React.useId();
	const members = new Map(org.members.map((member) => [member.userId, member]));
	const inTeam = new Set(team?.memberIds ?? []);
	const candidates = org.members.filter((member) => !inTeam.has(member.userId));
	const refresh = () => queryClient.invalidateQueries({ queryKey: ["multisite"] });
	const add = useMutation({
		mutationFn: (userId: string) => addTeamMember(org.id, team!.id, userId),
		onSuccess: async () => {
			await refresh();
			setCandidate(NO_ONE);
		},
	});
	const remove = useMutation({
		mutationFn: (userId: string) => removeTeamMember(org.id, team!.id, userId),
		onSuccess: () => void refresh(),
	});
	React.useEffect(() => {
		if (!team) return;
		setCandidate(NO_ONE);
		add.reset();
		remove.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when another team opens
	}, [team?.id]);

	const candidateItems = Object.fromEntries([
		[NO_ONE, t`Choose a member`],
		...candidates.map((member) => [member.userId, memberLabel(member, member.userId)]),
	]);

	return (
		<LayerDialog.Root open={team !== null} onOpenChange={(next) => !next && onClose()}>
			<LayerDialog.Content>
				<LayerDialog.Title>{team ? t`Members of ${team.name}` : t`Members`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`Only members of ${org.name} can be added. Removing someone from the team keeps them in the organization.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-4">
						{team && team.memberIds.length > 0 ? (
							<ul aria-label={t`Team members`} className="grid gap-1">
								{team.memberIds.map((userId) => {
									const member = members.get(userId);
									const label = memberLabel(member, userId);
									return (
										<li key={userId} className="flex items-center justify-between gap-3 py-1.5">
											<div className="min-w-0">
												<div className="truncate text-sm font-medium">{label}</div>
												{member?.email && member.email !== label && (
													<div className="truncate text-sm text-kumo-subtle">
														<bdi dir="ltr">{member.email}</bdi>
													</div>
												)}
											</div>
											<Button
												variant="ghost"
												shape="square"
												aria-label={t`Remove ${label} from the team`}
												disabled={remove.isPending}
												onClick={() => remove.mutate(userId)}
											>
												<Trash className="size-4 text-kumo-danger" />
											</Button>
										</li>
									);
								})}
							</ul>
						) : (
							<p className="text-sm text-kumo-subtle">{t`No one is in this team yet.`}</p>
						)}
						{candidates.length > 0 ? (
							<form
								id={formId}
								noValidate
								onSubmit={(event) => {
									event.preventDefault();
									if (candidate !== NO_ONE && !add.isPending) add.mutate(candidate);
								}}
							>
								<Select
									label={t`Add a member`}
									value={candidate}
									onValueChange={(next) => setCandidate(next === null ? NO_ONE : String(next))}
									items={candidateItems}
								>
									<Select.Option value={NO_ONE}>{t`Choose a member`}</Select.Option>
									{candidates.map((member) => (
										<Select.Option key={member.userId} value={member.userId}>
											{memberLabel(member, member.userId)}
										</Select.Option>
									))}
								</Select>
							</form>
						) : (
							<p className="text-sm text-kumo-subtle">
								{t`Everyone in ${org.name} is in this team.`}
							</p>
						)}
						<DialogError message={getMutationError(add.error ?? remove.error)} />
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Done`}>
					<LayerDialog.Action
						type="submit"
						form={formId}
						disabled={candidate === NO_ONE || add.isPending}
					>
						{add.isPending ? t`Adding...` : t`Add to team`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
