/**
 * A person's permissions on the current site of a multi-site admin, edited in place from the
 * Users page: their role on this site, the organization's custom roles they hold here, and,
 * when the deployment turns resource access on, their grants on this site's resources. It uses
 * the organization's APIs, so the same permission checks and the sign-in step-up apply.
 */

import { Badge, Banner, Button, Loader, Select } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	assignCustomRole,
	fetchAccessGrants,
	fetchOrganization,
	fetchOrganizationCollections,
	grantAccess,
	revokeAccess,
	setSiteRole,
	unassignCustomRole,
	type AccessGrant,
	type OrganizationDetail,
} from "../../lib/api";
import { needsReauthentication } from "../../lib/api/api-tokens.js";
import { DetailsPanel } from "../DetailsPanel.js";
import { DialogError, getMutationError } from "../DialogError.js";
import {
	AccessReauthenticateDialog,
	RELATIONS,
	splitRef,
	useRelationLabels,
} from "../multisite/AccessSection.js";
import { RouterLinkButton } from "../RouterLinkButton.js";
import { useRolesConfig } from "./useRolesConfig.js";

const ORG_ROLE = "org";
const NONE = "";
const WHOLE_SITE = "site";

export interface SitePermissionsPanelProps {
	orgId: string;
	siteId: string;
	userId: string;
	/** Shown while the organization loads. */
	userName: string;
	onClose: () => void;
}

export function SitePermissionsPanel({
	orgId,
	siteId,
	userId,
	userName,
	onClose,
}: SitePermissionsPanelProps) {
	const { t } = useLingui();
	const org = useQuery({
		queryKey: ["multisite", "org", orgId],
		queryFn: () => fetchOrganization(orgId),
	});
	const member = org.data?.members.find((candidate) => candidate.userId === userId);
	const name = member?.name || member?.email || userName;

	return (
		<DetailsPanel title={t`${name}'s permissions`} onClose={onClose}>
			{org.isLoading ? (
				<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
					<Loader size="sm" />
					<span>{t`Loading...`}</span>
				</div>
			) : org.error || !org.data ? (
				<Banner
					variant="error"
					title={t`Failed to load organization`}
					description={getMutationError(org.error) ?? undefined}
					role="alert"
				/>
			) : (
				<div className="grid gap-6">
					{!member ? (
						<Banner
							variant="secondary"
							description={t`${name} isn't a member of ${org.data.name}. Add them on the organization's page.`}
						/>
					) : (
						<>
							{!org.data.canManageMembers && (
								<Banner
									variant="secondary"
									description={t`Only the organization's admins can change permissions.`}
								/>
							)}
							<SiteRoleSection org={org.data} siteId={siteId} userId={userId} />
							{org.data.roles && (
								<CustomRolesSection org={org.data} siteId={siteId} userId={userId} />
							)}
							{org.data.resourceAccess && (
								<ResourceAccessSection org={org.data} siteId={siteId} userId={userId} />
							)}
						</>
					)}
					<div className="grid gap-2 border-t border-kumo-line pt-4">
						<p className="text-sm text-pretty text-kumo-subtle">
							{t`Membership, the organization role and removal are on the organization's page.`}
						</p>
						<div>
							<RouterLinkButton
								to="/organizations/$orgId"
								params={{ orgId }}
								search={{ tab: "members" }}
								variant="secondary"
								className="min-h-10"
							>
								{t`Open organization members`}
							</RouterLinkButton>
						</div>
					</div>
				</div>
			)}
		</DetailsPanel>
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
	const headingId = React.useId();
	return (
		<section aria-labelledby={headingId} className="grid min-w-0 gap-3">
			<div className="grid gap-1">
				<h3 id={headingId} className="text-base font-semibold">
					{title}
				</h3>
				{description && <p className="text-sm text-pretty text-kumo-subtle">{description}</p>}
			</div>
			{children}
		</section>
	);
}

function useInvalidateOrg() {
	const queryClient = useQueryClient();
	return () => {
		void queryClient.invalidateQueries({ queryKey: ["multisite"] });
		void queryClient.invalidateQueries({ queryKey: ["users"] });
	};
}

function SiteRoleSection({
	org,
	siteId,
	userId,
}: {
	org: OrganizationDetail;
	siteId: string;
	userId: string;
}) {
	const { t } = useLingui();
	const { roles, getRoleLabel } = useRolesConfig();
	const invalidate = useInvalidateOrg();
	const member = org.members.find((candidate) => candidate.userId === userId)!;
	const override = member.siteRoles.find((siteRole) => siteRole.siteId === siteId);
	const siteName = org.sites.find((site) => site.id === siteId)?.name ?? "";
	const mutation = useMutation({
		mutationFn: (role: number | null) => setSiteRole(siteId, userId, role),
		onSuccess: invalidate,
	});
	const orgRoleLabel = t`Organization role (${getRoleLabel(member.role)})`;
	const canTakeAway = member.role < 50;
	const items = Object.fromEntries([
		[ORG_ROLE, orgRoleLabel],
		...(canTakeAway ? [["0", t`No access`]] : []),
		...roles.map((role) => [String(role.value), role.label]),
	]);

	return (
		<PanelSection
			title={t`Role on this site`}
			description={t`A role here replaces their organization role on ${siteName} only.`}
		>
			<Select
				label={t`Role on ${siteName}`}
				value={override ? String(override.role) : ORG_ROLE}
				disabled={!org.canManageMembers || mutation.isPending}
				onValueChange={(next) => {
					if (next === null) return;
					const value = String(next);
					mutation.mutate(value === ORG_ROLE ? null : Number(value));
				}}
				items={items}
				className="min-h-10 w-full"
			>
				<Select.Option value={ORG_ROLE}>{orgRoleLabel}</Select.Option>
				{canTakeAway && <Select.Option value="0">{t`No access`}</Select.Option>}
				{roles.map((role) => (
					<Select.Option key={role.value} value={String(role.value)}>
						{role.label}
					</Select.Option>
				))}
			</Select>
			<DialogError message={getMutationError(mutation.error)} />
		</PanelSection>
	);
}

function CustomRolesSection({
	org,
	siteId,
	userId,
}: {
	org: OrganizationDetail;
	siteId: string;
	userId: string;
}) {
	const { t } = useLingui();
	const invalidate = useInvalidateOrg();
	const [roleId, setRoleId] = React.useState(NONE);
	const roles = org.roles ?? [];
	const held = roles.flatMap((role) =>
		role.assignments
			.filter(
				(assignment) =>
					assignment.userId === userId &&
					(assignment.siteId === siteId || assignment.siteId === null),
			)
			.map((assignment) => ({ role, assignment })),
	);
	const available = roles.filter(
		(role) =>
			!role.assignments.some(
				(assignment) => assignment.userId === userId && assignment.siteId === siteId,
			),
	);
	const assign = useMutation({
		mutationFn: (id: string) => assignCustomRole(org.id, id, { siteId, userId }),
		onSuccess: () => {
			setRoleId(NONE);
			invalidate();
		},
	});
	const unassign = useMutation({
		mutationFn: ({ role, assignment }: { role: string; assignment: string }) =>
			unassignCustomRole(org.id, role, assignment),
		onSuccess: invalidate,
	});
	const items = Object.fromEntries([
		[NONE, t`Choose a role`],
		...available.map((role) => [role.id, role.name]),
	]);

	return (
		<PanelSection
			title={t`Custom roles`}
			description={t`Roles the organization defines, added to their role on this site.`}
		>
			{held.length === 0 ? (
				<p className="text-sm text-kumo-subtle">{t`No custom roles here.`}</p>
			) : (
				<ul aria-label={t`Custom roles`} className="grid gap-2">
					{held.map(({ role, assignment }) => (
						<li
							key={assignment.id}
							className="flex min-h-10 items-center justify-between gap-2 rounded-lg border border-kumo-line px-3 py-1"
						>
							<span className="flex min-w-0 items-center gap-2">
								<span className="truncate text-sm font-medium" title={role.name}>
									{role.name}
								</span>
								{assignment.siteId === null && <Badge variant="neutral">{t`Every site`}</Badge>}
							</span>
							{org.canManageMembers && (
								<Button
									variant="ghost"
									size="sm"
									shape="square"
									className="min-h-10 min-w-10"
									aria-label={t`Take back ${role.name}`}
									disabled={unassign.isPending}
									onClick={() => unassign.mutate({ role: role.id, assignment: assignment.id })}
								>
									<Trash className="size-4 text-kumo-danger" />
								</Button>
							)}
						</li>
					))}
				</ul>
			)}
			{org.canManageMembers && available.length > 0 && (
				<div className="flex min-w-0 flex-wrap items-end gap-2">
					<Select
						label={t`Give a role`}
						value={roleId}
						onValueChange={(next) => setRoleId(next === null ? NONE : String(next))}
						items={items}
						className="min-h-10 min-w-0 flex-1"
					>
						<Select.Option value={NONE}>{t`Choose a role`}</Select.Option>
						{available.map((role) => (
							<Select.Option key={role.id} value={role.id}>
								{role.name}
							</Select.Option>
						))}
					</Select>
					<Button
						variant="secondary"
						icon={<Plus />}
						className="min-h-10"
						disabled={!roleId || assign.isPending}
						onClick={() => assign.mutate(roleId)}
					>
						{t`Give role`}
					</Button>
				</div>
			)}
			<DialogError message={getMutationError(assign.error ?? unassign.error)} />
		</PanelSection>
	);
}

function ResourceAccessSection({
	org,
	siteId,
	userId,
}: {
	org: OrganizationDetail;
	siteId: string;
	userId: string;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const relationLabels = useRelationLabels();
	const subject = `user:${userId}`;
	const [collection, setCollection] = React.useState(WHOLE_SITE);
	const [relation, setRelation] = React.useState("editor");
	const [signIn, setSignIn] = React.useState<null | (() => void)>(null);

	const grants = useQuery({
		queryKey: ["multisite", "access", org.id, siteId, "user", userId],
		queryFn: async () => {
			const mine: AccessGrant[] = [];
			let cursor: string | undefined;
			do {
				const page = await fetchAccessGrants(org.id, { siteId, cursor, limit: 100 });
				mine.push(...page.items.filter((grant) => grant.subject === subject));
				cursor = page.nextCursor;
			} while (cursor);
			return mine;
		},
	});
	const collections = useQuery({
		queryKey: ["multisite", "org-collections", org.id],
		queryFn: () => fetchOrganizationCollections(org.id),
	});
	const siteCollections = (collections.data ?? []).filter((item) => item.siteIds.includes(siteId));
	const collectionLabels = new Map(siteCollections.map((item) => [item.slug, item.label]));
	const relations = collection !== WHOLE_SITE ? RELATIONS.collection : RELATIONS.site;
	const chosenRelation = relations.includes(relation) ? relation : relations[0]!;

	const refresh = () =>
		void queryClient.invalidateQueries({ queryKey: ["multisite", "access", org.id] });
	const grant = useMutation({
		mutationFn: () =>
			grantAccess(org.id, {
				object: collection !== WHOLE_SITE ? `collection:${siteId}/${collection}` : `site:${siteId}`,
				relation: chosenRelation,
				subject,
			}),
		onSuccess: refresh,
		onError: (error) => {
			if (needsReauthentication(error)) setSignIn(() => () => grant.mutate());
		},
	});
	const revoke = useMutation({
		mutationFn: (item: AccessGrant) =>
			revokeAccess(org.id, { object: item.object, relation: item.relation, subject: item.subject }),
		onSuccess: refresh,
		onError: (error, item) => {
			if (needsReauthentication(error)) setSignIn(() => () => revoke.mutate(item));
		},
	});

	const describe = (ref: string) => {
		const { type, id } = splitRef(ref);
		const [, collectionSlug, entry] = id.split("/");
		const collectionName =
			(collectionSlug && collectionLabels.get(collectionSlug)) || collectionSlug || "";
		if (type === "site") return t`The whole site`;
		if (type === "collection") return collectionName;
		if (type === "entry") return t`Entry ${entry ?? ""} in ${collectionName}`;
		return ref;
	};
	const collectionItems = Object.fromEntries([
		[WHOLE_SITE, t`The whole site`],
		...siteCollections.map((item) => [item.slug, item.label]),
	]);
	const relationItems = Object.fromEntries(
		relations.map((value) => [value, relationLabels[value] ?? value]),
	);
	const error = [grant.error, revoke.error].find(
		(candidate) => candidate && !needsReauthentication(candidate),
	);

	return (
		<PanelSection
			title={t`Resource access`}
			description={t`Access adds to their role on this site. It never takes access away.`}
		>
			{grants.isLoading ? (
				<Loader size="sm" />
			) : (grants.data ?? []).length === 0 ? (
				<p className="text-sm text-kumo-subtle">{t`No access granted on this site.`}</p>
			) : (
				<ul aria-label={t`Resource access`} className="grid gap-2">
					{grants.data!.map((item) => (
						<li
							key={item.object + item.relation}
							className="flex min-h-10 items-center justify-between gap-2 rounded-lg border border-kumo-line px-3 py-1"
						>
							<span className="min-w-0 text-sm">
								<span className="font-medium">
									{relationLabels[item.relation] ?? item.relation}
								</span>{" "}
								<span className="text-kumo-subtle">{describe(item.object)}</span>
							</span>
							{org.canManageMembers && (
								<Button
									variant="ghost"
									size="sm"
									shape="square"
									className="min-h-10 min-w-10"
									aria-label={t`Remove ${relationLabels[item.relation] ?? item.relation} on ${describe(item.object)}`}
									disabled={revoke.isPending}
									onClick={() => revoke.mutate(item)}
								>
									<Trash className="size-4 text-kumo-danger" />
								</Button>
							)}
						</li>
					))}
				</ul>
			)}
			{org.canManageMembers && (
				<div className="grid min-w-0 gap-2 sm:grid-cols-2">
					<Select
						label={t`Collection`}
						value={collection}
						onValueChange={(next) => setCollection(next === null ? WHOLE_SITE : String(next))}
						items={collectionItems}
						className="min-h-10 w-full"
					>
						<Select.Option value={WHOLE_SITE}>{t`The whole site`}</Select.Option>
						{siteCollections.map((item) => (
							<Select.Option key={item.slug} value={item.slug}>
								{item.label}
							</Select.Option>
						))}
					</Select>
					<Select
						label={t`Access`}
						value={chosenRelation}
						onValueChange={(next) => setRelation(next === null ? "editor" : String(next))}
						items={relationItems}
						className="min-h-10 w-full"
					>
						{relations.map((value) => (
							<Select.Option key={value} value={value}>
								{relationLabels[value] ?? value}
							</Select.Option>
						))}
					</Select>
					<div className="sm:col-span-2">
						<Button
							variant="secondary"
							icon={<Plus />}
							className="min-h-10"
							disabled={grant.isPending}
							onClick={() => grant.mutate()}
						>
							{grant.isPending ? t`Granting...` : t`Grant access`}
						</Button>
					</div>
				</div>
			)}
			<DialogError message={error ? getMutationError(error) : null} />
			<AccessReauthenticateDialog
				open={signIn !== null}
				onClose={() => {
					setSignIn(null);
					grant.reset();
					revoke.reset();
				}}
				onConfirmed={() => {
					const retry = signIn;
					setSignIn(null);
					retry?.();
				}}
			/>
		</PanelSection>
	);
}
