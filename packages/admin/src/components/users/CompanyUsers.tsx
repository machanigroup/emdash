/**
 * The one Users page for a company of a multi-site deployment: its people, pending
 * invitations, teams and roles in one place. A person's role is changed from the badge in
 * their row; everything else about their access is in the side panel. Group admins pick the
 * company from a filter on this page; Company admins see their own company only.
 */

import {
	Badge,
	Banner,
	Button,
	Checkbox,
	DropdownMenu,
	InputArea,
	LayerDialog,
	Loader,
	Select,
	Tabs,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { CaretDown, Copy, UserPlus } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	addTeamMember,
	cancelInvite,
	fetchAccessGrants,
	fetchOrganization,
	fetchOrganizations,
	removeMember,
	removeTeamMember,
	resendInvite,
	revokeAccess,
	setSiteRole,
	updateMemberRole,
	type AccessGrant,
	type OrganizationDetail,
	type OrganizationMember,
} from "../../lib/api";
import {
	fetchRoleCatalogue,
	putInvitation,
	type Invitation,
	type InvitationRoleKey,
	type PlainRole,
} from "../../lib/api/invitations.js";
import { useListUrlState } from "../../lib/list-url-state.js";
import { formatDate } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import {
	DataTable,
	DataTableMessage,
	RowActionsMenu,
	RowMeta,
	RowTitleButton,
	secondaryColumn,
	tertiaryColumn,
} from "../DataTable.js";
import { DetailsPanel } from "../DetailsPanel.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { splitRef, useRelationLabels } from "../multisite/AccessSection.js";
import { RolesSection } from "../multisite/RolesSection.js";
import { TeamsSection } from "../multisite/TeamsSection.js";
import {
	FILTER_CONTROL_CLASS,
	FILTER_CONTROL_SIZE,
	TableToolbar,
	TableToolbarSearch,
} from "../TableToolbar.js";
import { UserAvatar } from "../UserAvatar.js";

const SITE_ADMIN = 50;
const NO_ACCESS = 0;
const SAME_AS_ROLE = "same";
const COMPANY_ROLE_KEYS: InvitationRoleKey[] = [
	"viewer",
	"contributor",
	"author",
	"editor",
	"company_admin",
];
const SITE_ROLE_KEYS: InvitationRoleKey[] = [
	"viewer",
	"contributor",
	"author",
	"editor",
	"site_admin",
];

type Tab = "people" | "invitations" | "teams" | "roles";

/** The same colours as the native role badges, by role level. */
function badgeVariant(level: number) {
	if (level >= SITE_ADMIN) return "red" as const;
	if (level >= 40) return "purple" as const;
	if (level >= 30) return "green" as const;
	if (level >= 20) return "blue" as const;
	return "neutral" as const;
}

/** A role with its plain name, such as Company admin or Site admin. */
function RoleBadge({ role, label }: { role: number; label: string }) {
	return (
		<Badge variant={badgeVariant(role)} className="text-xs">
			{label}
		</Badge>
	);
}

function useCatalogue() {
	return useQuery({
		queryKey: ["multisite", "roles"],
		queryFn: fetchRoleCatalogue,
		staleTime: 300_000,
	});
}

function levelKey(level: number): InvitationRoleKey {
	if (level >= 40) return "editor";
	if (level >= 30) return "author";
	if (level >= 20) return "contributor";
	return "viewer";
}

/** The plain name of a role level held as a company role (50 is Company admin) or on a site (50 is Site admin). */
function useRoleNames() {
	const { t } = useLingui();
	const catalogue = useCatalogue().data ?? [];
	const byKey = new Map(catalogue.map((role) => [role.key, role]));
	const name = (key: string, fallback: string) =>
		byKey.get(key as PlainRole["key"])?.name ?? fallback;
	return {
		catalogue,
		byKey,
		company: (level: number) =>
			level >= SITE_ADMIN
				? name("company_admin", t`Company admin`)
				: name(levelKey(level), levelKey(level)),
		site: (level: number) =>
			level === NO_ACCESS
				? t`No access`
				: level >= SITE_ADMIN
					? name("site_admin", t`Site admin`)
					: name(levelKey(level), levelKey(level)),
		levelOf: (key: InvitationRoleKey) => byKey.get(key)?.emdashRole ?? 10,
	};
}

export interface CompanyUsersProps {
	/** The company to show first: the selected site's, or the one in the URL. */
	orgId: string | null;
	/** The site the admin is on, if any. */
	siteId: string | null;
}

export function CompanyUsers({ orgId: defaultOrgId, siteId }: CompanyUsersProps) {
	const { t, i18n } = useLingui();
	const state = useListUrlState();
	const orgs = useQuery({ queryKey: ["multisite", "orgs"], queryFn: () => fetchOrganizations() });
	const isGroupAdmin = orgs.data?.canCreate === true;
	const orgId = state.get("org") || defaultOrgId || orgs.data?.items[0]?.id || null;
	const org = useQuery({
		queryKey: ["multisite", "org", orgId],
		queryFn: () => fetchOrganization(orgId!),
		enabled: orgId !== null,
	});
	const [inviting, setInviting] = React.useState(false);

	if (org.isLoading || (orgId === null && orgs.isLoading)) {
		return (
			<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
				<Loader size="sm" />
				<span>{t`Loading...`}</span>
			</div>
		);
	}
	if (org.error || !org.data) {
		return (
			<Banner
				variant="error"
				title={t`Failed to load the company`}
				description={getMutationError(org.error) ?? undefined}
				role="alert"
			/>
		);
	}
	const detail = org.data;
	const requested = state.get("tab");
	const tab: Tab =
		requested === "invitations" || requested === "teams" || requested === "roles"
			? requested
			: "people";
	const tabOptions: Array<{ value: Tab; name: string; count?: number }> = [
		{ value: "people", name: t`People`, count: detail.members.length },
		{ value: "invitations", name: t`Invitations`, count: detail.invites.length },
		...(detail.teams
			? [{ value: "teams" as const, name: t`Teams`, count: detail.teams.length }]
			: []),
		{ value: "roles", name: t`Roles` },
	];
	const text = (option: { name: string; count?: number }) =>
		option.count === undefined ? option.name : `${option.name} (${i18n.number(option.count)})`;
	const showTab = (value: string) =>
		state.set({ tab: value === "people" ? null : value, q: null }, { push: true });
	const siteName = siteId ? detail.sites.find((site) => site.id === siteId)?.name : undefined;

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
				<div className="min-w-0">
					<h1 className="text-2xl font-semibold leading-tight">{t`Users`}</h1>
					<p className="mt-1 text-sm text-kumo-subtle">
						{siteName
							? t`Everyone who can work on ${siteName}, from ${detail.name}. Change a role or access right here.`
							: t`Everyone in ${detail.name}. Change a role or access right here.`}
					</p>
				</div>
				{detail.canManageMembers && (
					<Button icon={<UserPlus />} onClick={() => setInviting(true)}>
						{t`Invite people`}
					</Button>
				)}
			</div>
			<div className="@container">
				<div className="flex flex-wrap items-end gap-3">
					<Tabs
						variant="underline"
						className="min-w-0 flex-1 @max-md:hidden"
						value={tab}
						onValueChange={(value) => showTab(String(value))}
						tabs={tabOptions.map((option) => ({ value: option.value, label: text(option) }))}
					/>
					<Select
						aria-label={t`Section`}
						value={tab}
						onValueChange={(value) => value !== null && showTab(String(value))}
						items={Object.fromEntries(tabOptions.map((option) => [option.value, text(option)]))}
						className="hidden min-h-10 w-full @max-md:block"
					>
						{tabOptions.map((option) => (
							<Select.Option key={option.value} value={option.value}>
								{text(option)}
							</Select.Option>
						))}
					</Select>
					{isGroupAdmin && (orgs.data?.items.length ?? 0) > 1 && (
						<Select
							aria-label={t`Company`}
							size={FILTER_CONTROL_SIZE}
							className={`${FILTER_CONTROL_CLASS} @max-md:w-full`}
							value={detail.id}
							onValueChange={(value) =>
								value !== null && state.set({ org: String(value), q: null }, { push: true })
							}
							items={Object.fromEntries(
								(orgs.data?.items ?? []).map((item) => [item.id, item.name]),
							)}
						>
							{(orgs.data?.items ?? []).map((item) => (
								<Select.Option key={item.id} value={item.id}>
									{item.name}
								</Select.Option>
							))}
						</Select>
					)}
				</div>
			</div>
			{tab === "invitations" ? (
				<InvitationsTab org={detail} />
			) : tab === "teams" && detail.teams ? (
				<TeamsSection org={detail} />
			) : tab === "roles" ? (
				<RolesTab org={detail} />
			) : (
				<PeopleTab org={detail} siteId={siteId} />
			)}
			{inviting && (
				<InvitePeopleDialog
					org={detail}
					companies={isGroupAdmin ? (orgs.data?.items ?? []) : []}
					siteId={siteId}
					onClose={() => setInviting(false)}
				/>
			)}
		</div>
	);
}

function useInvalidate() {
	const queryClient = useQueryClient();
	return () => void queryClient.invalidateQueries({ queryKey: ["multisite"] });
}

function useOrgGrants(org: OrganizationDetail) {
	return useQuery({
		queryKey: ["multisite", "access", org.id, "all"],
		queryFn: () => fetchAccessGrants(org.id, { limit: 100 }),
		enabled: org.resourceAccess === true,
	});
}

function memberName(member: OrganizationMember) {
	return member.name || member.email || member.userId;
}

/** The sites a member can open: every site of the company except those set to no access. */
function memberSites(org: OrganizationDetail, member: OrganizationMember) {
	const closed = new Set(
		member.siteRoles.filter((role) => role.role === NO_ACCESS).map((role) => role.siteId),
	);
	return org.sites.filter((site) => site.status === "active" && !closed.has(site.id));
}

function PeopleTab({ org, siteId }: { org: OrganizationDetail; siteId: string | null }) {
	const { t, i18n } = useLingui();
	const state = useListUrlState();
	const names = useRoleNames();
	const grants = useOrgGrants(org);
	const [query, setQuery] = React.useState(state.get("q") ?? "");
	const [roleFilter, setRoleFilter] = React.useState("all");
	const [openUserId, setOpenUserId] = React.useState<string | null>(null);
	const [removing, setRemoving] = React.useState<OrganizationMember | null>(null);
	const invalidate = useInvalidate();
	const changeRole = useMutation({
		mutationFn: ({ userId, role }: { userId: string; role: number }) =>
			updateMemberRole(org.id, userId, role),
		onSuccess: invalidate,
	});
	const remove = useMutation({
		mutationFn: (userId: string) => removeMember(org.id, userId),
		onSuccess: () => {
			setRemoving(null);
			setOpenUserId(null);
			invalidate();
		},
	});

	const needle = query.trim().toLowerCase();
	const members = org.members.filter(
		(member) =>
			(!needle ||
				member.email?.toLowerCase().includes(needle) ||
				member.name?.toLowerCase().includes(needle)) &&
			(roleFilter === "all" || String(member.role) === roleFilter),
	);
	const grantsFor = (userId: string) =>
		(grants.data?.items ?? []).filter((grant) => grant.subject === `user:${userId}`);
	const roleItems: Record<string, string> = Object.fromEntries([
		["all", t`All roles`],
		...COMPANY_ROLE_KEYS.map((key) => [
			String(names.levelOf(key)),
			names.company(names.levelOf(key)),
		]),
	]);
	const openMember = org.members.find((member) => member.userId === openUserId) ?? null;

	return (
		<div className="space-y-4">
			<TableToolbar>
				<TableToolbarSearch
					placeholder={t`Search by name or email...`}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					aria-label={t`Search people`}
				/>
				<Select
					size={FILTER_CONTROL_SIZE}
					className={FILTER_CONTROL_CLASS}
					value={roleFilter}
					onValueChange={(value) => value !== null && setRoleFilter(String(value))}
					items={roleItems}
					aria-label={t`Filter by role`}
				>
					{Object.entries(roleItems).map(([value, label]) => (
						<Select.Option key={value} value={value}>
							{label}
						</Select.Option>
					))}
				</Select>
			</TableToolbar>
			<DataTable>
				<thead>
					<tr>
						<th scope="col">{t`Person`}</th>
						<th scope="col" {...secondaryColumn}>
							{t`Role`}
						</th>
						<th scope="col" {...secondaryColumn}>
							{t`Sites`}
						</th>
						<th scope="col" {...tertiaryColumn}>
							{t`Extra access`}
						</th>
						<th scope="col" {...tertiaryColumn}>
							{t`Last sign-in`}
						</th>
						<th scope="col">
							<span className="sr-only">{t`Actions`}</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{members.length === 0 ? (
						<DataTableMessage colSpan={6}>{t`No one matches these filters.`}</DataTableMessage>
					) : (
						members.map((member) => {
							const sites = memberSites(org, member);
							const extra = grantsFor(member.userId).length;
							const badge = (
								<RoleBadgeMenu
									label={names.company(member.role)}
									role={member.role}
									disabled={!org.canManageMembers || changeRole.isPending}
									choices={COMPANY_ROLE_KEYS.map((key) => ({
										value: names.levelOf(key),
										label: names.company(names.levelOf(key)),
										description: names.byKey.get(key)?.description ?? "",
									}))}
									onChange={(role) => changeRole.mutate({ userId: member.userId, role })}
									name={memberName(member)}
								/>
							);
							return (
								<tr key={member.userId}>
									<td>
										<div className="flex items-center gap-3">
											<UserAvatar
												user={{ id: member.userId, name: member.name, avatarUrl: member.avatarUrl }}
												size={32}
											/>
											<div className="min-w-0 wrap-anywhere">
												<RowTitleButton dir="auto" onClick={() => setOpenUserId(member.userId)}>
													{memberName(member)}
												</RowTitleButton>
												{member.name && member.email && (
													<div className="text-sm text-kumo-subtle">
														<bdi dir="ltr">{member.email}</bdi>
													</div>
												)}
												<RowMeta>{badge}</RowMeta>
											</div>
										</div>
									</td>
									<td {...secondaryColumn}>{badge}</td>
									<td {...secondaryColumn}>
										<div className="flex flex-wrap gap-1">
											{sites.slice(0, 2).map((site) => (
												<Badge key={site.id} variant="neutral">
													{site.name}
												</Badge>
											))}
											{sites.length > 2 && (
												<span className="text-sm text-kumo-subtle">
													{t`+${i18n.number(sites.length - 2)}`}
												</span>
											)}
											{sites.length === 0 && <span className="text-kumo-subtle">{t`None`}</span>}
										</div>
									</td>
									<td className="text-kumo-subtle" {...tertiaryColumn}>
										{extra === 0 ? t`None` : t`${i18n.number(extra)} extra`}
									</td>
									<td className="whitespace-nowrap text-kumo-subtle" {...tertiaryColumn}>
										<bdi>
											{member.lastLoginAt ? formatDate(member.lastLoginAt, i18n.locale) : t`Never`}
										</bdi>
									</td>
									<td className="w-10 text-end">
										<RowActionsMenu label={t`Actions for ${memberName(member)}`}>
											<DropdownMenu.Item onClick={() => setOpenUserId(member.userId)}>
												{t`Edit access`}
											</DropdownMenu.Item>
											{org.canManageMembers && (
												<DropdownMenu.Item variant="danger" onClick={() => setRemoving(member)}>
													{t`Remove from ${org.name}`}
												</DropdownMenu.Item>
											)}
										</RowActionsMenu>
									</td>
								</tr>
							);
						})
					)}
				</tbody>
			</DataTable>
			<DialogError message={getMutationError(changeRole.error)} />
			{openMember && (
				<AccessPanel
					key={openMember.userId}
					org={org}
					member={openMember}
					grants={grantsFor(openMember.userId)}
					siteId={siteId}
					onRemove={() => setRemoving(openMember)}
					onClose={() => setOpenUserId(null)}
				/>
			)}
			<ConfirmDialog
				open={removing !== null}
				onClose={() => {
					setRemoving(null);
					remove.reset();
				}}
				title={t`Remove from ${org.name}?`}
				description={t`${removing ? memberName(removing) : ""} loses access to every site of ${org.name} and is signed out of them.`}
				confirmLabel={t`Remove`}
				pendingLabel={t`Removing...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => removing && remove.mutate(removing.userId)}
			/>
		</div>
	);
}

/** A role badge that opens a menu of roles, each with what it allows. */
function RoleBadgeMenu({
	label,
	role,
	choices,
	disabled,
	onChange,
	name,
}: {
	label: string;
	role: number;
	choices: Array<{ value: number; label: string; description: string }>;
	disabled?: boolean;
	onChange: (role: number) => void;
	name: string;
}) {
	const { t } = useLingui();
	if (disabled) return <RoleBadge role={role} label={label} />;
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				render={
					<button
						type="button"
						className="inline-flex min-h-6 items-center gap-0.5 rounded-full pointer-coarse:min-h-10"
						aria-label={t`Role of ${name}: ${label}. Change role`}
					>
						<RoleBadge role={role} label={label} />
						<CaretDown aria-hidden="true" size={12} className="text-kumo-subtle" />
					</button>
				}
			/>
			<DropdownMenu.Content align="start">
				{choices.map((choice) => (
					<DropdownMenu.Item key={choice.value} onClick={() => onChange(choice.value)}>
						<div className="grid max-w-72 gap-0.5 py-0.5">
							<span className="font-medium">
								{choice.label}
								{choice.value === role && <span className="sr-only">{t` (current)`}</span>}
							</span>
							{choice.description && (
								<span className="text-xs text-kumo-subtle">{choice.description}</span>
							)}
						</div>
					</DropdownMenu.Item>
				))}
			</DropdownMenu.Content>
		</DropdownMenu>
	);
}

function PanelSection({
	title,
	description,
	children,
}: {
	title: string;
	description?: string;
	children: React.ReactNode;
}) {
	return (
		<section className="grid min-w-0 gap-3 border-b border-kumo-line pb-5 last:border-b-0">
			<div>
				<h3 className="text-sm font-semibold">{title}</h3>
				{description && (
					<p className="mt-0.5 text-sm text-pretty wrap-anywhere text-kumo-subtle">{description}</p>
				)}
			</div>
			{children}
		</section>
	);
}

function AccessPanel({
	org,
	member,
	grants,
	siteId,
	onRemove,
	onClose,
}: {
	org: OrganizationDetail;
	member: OrganizationMember;
	grants: AccessGrant[];
	siteId: string | null;
	onRemove: () => void;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const names = useRoleNames();
	const relationLabels = useRelationLabels();
	const invalidate = useInvalidate();
	const canManage = org.canManageMembers;
	const role = useMutation({
		mutationFn: (next: number) => updateMemberRole(org.id, member.userId, next),
		onSuccess: invalidate,
	});
	const siteRole = useMutation({
		mutationFn: ({ site, next }: { site: string; next: number | null }) =>
			setSiteRole(site, member.userId, next),
		onSuccess: invalidate,
	});
	const revoke = useMutation({
		mutationFn: (grant: AccessGrant) =>
			revokeAccess(org.id, {
				object: grant.object,
				relation: grant.relation,
				subject: grant.subject,
			}),
		onSuccess: invalidate,
	});
	const team = useMutation({
		mutationFn: ({ teamId, inTeam }: { teamId: string; inTeam: boolean }) =>
			inTeam
				? addTeamMember(org.id, teamId, member.userId)
				: removeTeamMember(org.id, teamId, member.userId),
		onSuccess: invalidate,
	});
	const isCompanyAdmin = member.role >= SITE_ADMIN;
	const companyRole = names.company(member.role);
	const siteNames = new Map(org.sites.map((site) => [site.id, site.name]));
	const error =
		getMutationError(role.error) ??
		getMutationError(siteRole.error) ??
		getMutationError(revoke.error) ??
		getMutationError(team.error);

	return (
		<DetailsPanel title={memberName(member)} onClose={onClose}>
			<div className="grid min-w-0 grid-cols-1 gap-5">
				<p className="text-sm wrap-anywhere text-kumo-subtle">
					{member.email && <bdi dir="ltr">{member.email}</bdi>}
					{member.email && " · "}
					{org.name}
				</p>
				<PanelSection
					title={t`Role`}
					description={t`Applies to every ${org.name} site unless a site says otherwise.`}
				>
					<div role="radiogroup" aria-label={t`Role`} className="grid min-w-0 grid-cols-1 gap-2">
						{COMPANY_ROLE_KEYS.map((key) => {
							const level = names.levelOf(key);
							const checked = member.role === level;
							return (
								<label
									key={key}
									className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${
										checked ? "border-kumo-brand bg-kumo-tint" : "border-kumo-line"
									}`}
								>
									<input
										type="radio"
										name={`role-${member.userId}`}
										className="mt-1"
										checked={checked}
										disabled={!canManage || role.isPending}
										onChange={() => role.mutate(level)}
									/>
									<span className="grid min-w-0 gap-0.5">
										<span className="text-sm font-medium">{names.company(level)}</span>
										<span className="text-xs text-pretty wrap-anywhere text-kumo-subtle">
											{names.byKey.get(key)?.description}
										</span>
									</span>
								</label>
							);
						})}
					</div>
				</PanelSection>
				<PanelSection title={t`Sites`}>
					<div className="grid gap-3">
						{org.sites.map((site) => {
							const override = member.siteRoles.find((entry) => entry.siteId === site.id);
							const value = override ? String(override.role) : SAME_AS_ROLE;
							const items: Record<string, string> = Object.fromEntries([
								[SAME_AS_ROLE, t`Same as role (${companyRole})`],
								...SITE_ROLE_KEYS.map((key) => [
									String(names.levelOf(key)),
									names.site(names.levelOf(key)),
								]),
								...(isCompanyAdmin ? [] : [[String(NO_ACCESS), t`No access`]]),
							]);
							return (
								<div key={site.id} className="grid min-w-0 gap-1">
									<span className="min-w-0 text-sm wrap-anywhere" aria-hidden="true">
										{site.name}
									</span>
									<Select
										aria-label={t`Role on ${site.name}`}
										value={value}
										disabled={!canManage || siteRole.isPending}
										onValueChange={(next) =>
											next !== null &&
											siteRole.mutate({
												site: site.id,
												next: next === SAME_AS_ROLE ? null : Number(next),
											})
										}
										items={items}
										className="min-h-10 w-full"
									>
										{Object.entries(items).map(([itemValue, label]) => (
											<Select.Option key={itemValue} value={itemValue}>
												{label}
											</Select.Option>
										))}
									</Select>
								</div>
							);
						})}
					</div>
				</PanelSection>
				{org.resourceAccess && (
					<PanelSection
						title={t`Extra access`}
						description={t`Adds to their role on one site, section or entry. Never takes access away.`}
					>
						{grants.length === 0 ? (
							<p className="text-sm text-kumo-subtle">{t`No extra access.`}</p>
						) : (
							<ul className="grid gap-2" aria-label={t`Extra access`}>
								{grants.map((grant) => {
									const object = splitRef(grant.object);
									const where =
										(grant.siteId && siteNames.get(grant.siteId)) ||
										object.id.split("/").slice(1).join("/");
									return (
										<li
											key={`${grant.object}#${grant.relation}`}
											className="flex items-center justify-between gap-2 text-sm"
										>
											<span className="min-w-0">
												<span className="font-medium">
													{relationLabels[grant.relation] ?? grant.relation}
												</span>{" "}
												<span className="text-kumo-subtle">{where}</span>
											</span>
											{canManage && (
												<Button
													variant="ghost"
													size="sm"
													disabled={revoke.isPending}
													onClick={() => revoke.mutate(grant)}
												>
													{t`Remove`}
												</Button>
											)}
										</li>
									);
								})}
							</ul>
						)}
						{canManage && siteId && (
							<p className="text-sm text-kumo-subtle">
								{t`To give extra access on ${siteNames.get(siteId) ?? ""}, open the site's Users list and choose the person.`}
							</p>
						)}
					</PanelSection>
				)}
				{org.teams && org.teams.length > 0 && (
					<PanelSection title={t`Teams`}>
						<div className="grid gap-2">
							{org.teams.map((item) => (
								<Checkbox
									key={item.id}
									label={item.name}
									checked={item.memberIds.includes(member.userId)}
									disabled={!canManage || team.isPending}
									onCheckedChange={(checked) =>
										team.mutate({ teamId: item.id, inTeam: checked === true })
									}
								/>
							))}
						</div>
					</PanelSection>
				)}
				<DialogError message={error} />
				{canManage && (
					<div className="flex flex-wrap items-center justify-between gap-3">
						<Button
							variant="ghost"
							className="h-auto min-h-10 max-w-full whitespace-normal text-start wrap-anywhere text-kumo-danger"
							onClick={onRemove}
						>
							{t`Remove from ${org.name}`}
						</Button>
						<span className="text-xs text-kumo-subtle">{t`Saved as you change it`}</span>
					</div>
				)}
			</div>
		</DetailsPanel>
	);
}

function InvitationsTab({ org }: { org: OrganizationDetail }) {
	const { t, i18n } = useLingui();
	const names = useRoleNames();
	const invalidate = useInvalidate();
	const toastManager = useKumoToastManager();
	const cancel = useMutation({
		mutationFn: (email: string) => cancelInvite(org.id, email),
		onSuccess: invalidate,
	});
	const resend = useMutation({
		mutationFn: (email: string) => resendInvite(org.id, email),
		onSuccess: (result) => {
			invalidate();
			toastManager.add({
				title:
					result.emailDelivery === "sent"
						? t`Invitation sent to ${result.email}`
						: t`Invitation renewed for ${result.email}`,
				variant: "success",
				timeout: 3000,
			});
		},
	});
	return (
		<div className="space-y-3">
			<DataTable>
				<thead>
					<tr>
						<th scope="col">{t`Email`}</th>
						<th scope="col" {...secondaryColumn}>
							{t`Role`}
						</th>
						<th scope="col" {...tertiaryColumn}>
							{t`Expires`}
						</th>
						<th scope="col">
							<span className="sr-only">{t`Actions`}</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{org.invites.length === 0 ? (
						<DataTableMessage colSpan={4}>{t`No pending invitations.`}</DataTableMessage>
					) : (
						org.invites.map((invite) => (
							<tr key={invite.email}>
								<td className="wrap-anywhere">
									<bdi dir="ltr">{invite.email}</bdi>
									<RowMeta>
										<RoleBadge role={invite.role} label={names.company(invite.role)} />
									</RowMeta>
								</td>
								<td {...secondaryColumn}>
									<RoleBadge role={invite.role} label={names.company(invite.role)} />
								</td>
								<td className="whitespace-nowrap text-kumo-subtle" {...tertiaryColumn}>
									{invite.expired
										? t`Expired`
										: invite.expiresAt
											? formatDate(invite.expiresAt, i18n.locale)
											: ""}
								</td>
								<td className="w-10 text-end">
									{org.canManageMembers && (
										<RowActionsMenu label={t`Actions for ${invite.email}`}>
											<DropdownMenu.Item onClick={() => resend.mutate(invite.email)}>
												{t`Resend`}
											</DropdownMenu.Item>
											<DropdownMenu.Item
												variant="danger"
												onClick={() => cancel.mutate(invite.email)}
											>
												{t`Cancel invitation`}
											</DropdownMenu.Item>
										</RowActionsMenu>
									)}
								</td>
							</tr>
						))
					)}
				</tbody>
			</DataTable>
			<DialogError message={getMutationError(cancel.error) ?? getMutationError(resend.error)} />
		</div>
	);
}

function RolesTab({ org }: { org: OrganizationDetail }) {
	const { t } = useLingui();
	const catalogue = useCatalogue();
	return (
		<div className="space-y-6">
			<section className="space-y-2">
				<h2 className="text-base font-semibold">{t`Roles`}</h2>
				<p className="text-sm text-kumo-subtle">
					{t`Each role is one EmDash role. A person has one company role, and can have a different role, or no access, on a site.`}
				</p>
				<DataTable>
					<thead>
						<tr>
							<th scope="col">{t`Role`}</th>
							<th scope="col" {...secondaryColumn}>
								{t`Can`}
							</th>
							<th scope="col" {...tertiaryColumn}>
								{t`EmDash role`}
							</th>
						</tr>
					</thead>
					<tbody>
						{(catalogue.data ?? []).map((role) => (
							<tr key={role.key}>
								<td className="font-medium">
									{role.name}
									<RowMeta>
										<span className="text-sm text-kumo-subtle">{role.description}</span>
									</RowMeta>
								</td>
								<td className="text-kumo-subtle" {...secondaryColumn}>
									{role.description}
								</td>
								<td className="text-kumo-subtle" {...tertiaryColumn}>
									{role.emdashRoleName}
								</td>
							</tr>
						))}
					</tbody>
				</DataTable>
			</section>
			{org.roles && <RolesSection org={org} />}
		</div>
	);
}

const EMAIL_SPLIT = /[\s,;]+/;

interface InviteOutcome {
	email: string;
	invitation?: Invitation;
	error?: string;
}

/**
 * Invites one or more people to a company with a role and the sites they get. People
 * already in the company keep their access; they are listed as such. A Site admin who isn't a
 * Company admin invites to their own site only, which the server enforces.
 */
export function InvitePeopleDialog({
	org,
	companies,
	siteId,
	siteOnly = false,
	onClose,
}: {
	org: OrganizationDetail;
	/** Companies a Group admin can choose from; empty for everyone else. */
	companies: Array<{ id: string; name: string }>;
	siteId: string | null;
	/** Invite to the current site only, as a Site admin. */
	siteOnly?: boolean;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const names = useRoleNames();
	const invalidate = useInvalidate();
	const [emails, setEmails] = React.useState("");
	const [companyId, setCompanyId] = React.useState(org.id);
	const [roleKey, setRoleKey] = React.useState<InvitationRoleKey>("author");
	const activeSites = org.sites.filter((site) => site.status === "active");
	const [chosen, setChosen] = React.useState<Set<string>>(
		() => new Set(siteOnly && siteId ? [siteId] : activeSites.map((site) => site.id)),
	);
	const [outcomes, setOutcomes] = React.useState<InviteOutcome[] | null>(null);
	const [copied, setCopied] = React.useState<string | null>(null);
	const addresses = [
		...new Set(emails.split(EMAIL_SPLIT).map((value) => value.trim().toLowerCase())),
	].filter((value) => value.includes("@"));
	const sameCompany = companyId === org.id;
	const roleKeys = siteOnly
		? COMPANY_ROLE_KEYS.filter((key) => key !== "company_admin")
		: COMPANY_ROLE_KEYS;
	const send = useMutation({
		mutationFn: async () => {
			const results: InviteOutcome[] = [];
			for (const email of addresses) {
				const sites =
					!sameCompany || roleKey === "company_admin"
						? undefined
						: siteOnly
							? siteId
								? [{ siteId, role: null }]
								: []
							: activeSites.map((site) => ({
									siteId: site.id,
									role: chosen.has(site.id) ? null : ("no_access" as const),
								}));
				try {
					// oxlint-disable-next-line no-await-in-loop -- one person at a time, so limits are respected in order
					const invitation = await putInvitation(email, { orgId: companyId, role: roleKey, sites });
					results.push({ email, invitation });
				} catch (error) {
					results.push({
						email,
						error: getMutationError(error) ?? t`Failed to send the invitation`,
					});
				}
			}
			return results;
		},
		onSuccess: (results) => {
			setOutcomes(results);
			invalidate();
		},
	});
	const outcomeText = (outcome: InviteOutcome) => {
		if (outcome.error) return outcome.error;
		const invitation = outcome.invitation;
		if (!invitation) return "";
		if (invitation.state === "member") return t`Added`;
		if (invitation.emailDelivery === "sent") return t`Invitation sent`;
		return t`Not emailed. Send them the link.`;
	};

	return (
		<LayerDialog.Root open onOpenChange={(next) => !next && !send.isPending && onClose()}>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Invite people`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`They sign in using this address. The invitation lasts 7 days.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					{outcomes ? (
						<ul className="grid gap-3" aria-label={t`Invitations`}>
							{outcomes.map((outcome) => (
								<li key={outcome.email} className="grid gap-1 text-sm">
									<span className="font-medium">
										<bdi dir="ltr">{outcome.email}</bdi>
									</span>
									<span className={outcome.error ? "text-kumo-danger" : "text-kumo-subtle"}>
										{outcomeText(outcome)}
									</span>
									{outcome.invitation?.inviteUrl && (
										<Button
											variant="secondary"
											size="sm"
											icon={<Copy />}
											className="justify-self-start"
											onClick={() =>
												void navigator.clipboard
													.writeText(outcome.invitation?.inviteUrl ?? "")
													.then(() => setCopied(outcome.email))
											}
										>
											{copied === outcome.email ? t`Copied` : t`Copy link`}
										</Button>
									)}
								</li>
							))}
						</ul>
					) : (
						<div className="grid gap-4">
							<InputArea
								label={t`Email addresses`}
								value={emails}
								rows={3}
								onChange={(event) => setEmails(event.target.value)}
							/>
							{companies.length > 1 && (
								<Select
									label={t`Company`}
									value={companyId}
									onValueChange={(value) => value !== null && setCompanyId(String(value))}
									items={Object.fromEntries(companies.map((company) => [company.id, company.name]))}
									className="min-h-10 w-full"
								>
									{companies.map((company) => (
										<Select.Option key={company.id} value={company.id}>
											{company.name}
										</Select.Option>
									))}
								</Select>
							)}
							<Select
								label={t`Role`}
								value={roleKey}
								onValueChange={(value) => value !== null && setRoleKey(value)}
								items={Object.fromEntries(
									roleKeys.map((key) => [key, names.company(names.levelOf(key))]),
								)}
								className="min-h-10 w-full"
							>
								{roleKeys.map((key) => (
									<Select.Option key={key} value={key}>
										<span className="grid gap-0.5">
											<span>{names.company(names.levelOf(key))}</span>
											<span className="text-xs text-kumo-subtle">
												{names.byKey.get(key)?.description}
											</span>
										</span>
									</Select.Option>
								))}
							</Select>
							{sameCompany &&
								roleKey !== "company_admin" &&
								!siteOnly &&
								activeSites.length > 1 && (
									<fieldset className="grid gap-2">
										<legend className="mb-2 text-sm font-medium">{t`Sites`}</legend>
										<div className="flex flex-wrap gap-2">
											{activeSites.map((site) => {
												const on = chosen.has(site.id);
												return (
													<button
														key={site.id}
														type="button"
														aria-pressed={on}
														onClick={() =>
															setChosen((current) => {
																const next = new Set(current);
																if (on) next.delete(site.id);
																else next.add(site.id);
																return next;
															})
														}
														className={`min-h-9 rounded-full border px-3 text-sm ${
															on
																? "border-kumo-brand bg-kumo-tint text-kumo-default"
																: "border-kumo-line text-kumo-subtle"
														}`}
													>
														{site.name}
													</button>
												);
											})}
										</div>
									</fieldset>
								)}
							{siteOnly && (
								<p className="text-sm text-kumo-subtle">
									{t`As a Site admin, you invite people to this site only.`}
								</p>
							)}
							<DialogError message={getMutationError(send.error)} />
						</div>
					)}
				</LayerDialog.Body>
				{outcomes ? (
					<LayerDialog.Actions dismissLabel={t`Done`}>
						<LayerDialog.Action
							key="invite-more"
							onClick={() => {
								setOutcomes(null);
								setEmails("");
								setCopied(null);
								send.reset();
							}}
						>
							{t`Invite more`}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				) : (
					<LayerDialog.Actions dismissLabel={t`Cancel`}>
						<LayerDialog.Action
							disabled={
								addresses.length === 0 || send.isPending || (sameCompany && chosen.size === 0)
							}
							onClick={() => send.mutate()}
						>
							{send.isPending
								? t`Sending...`
								: addresses.length > 1
									? t`Send ${addresses.length} invitations`
									: t`Send invitation`}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				)}
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
