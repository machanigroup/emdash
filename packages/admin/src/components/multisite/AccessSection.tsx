/**
 * Resource access for an organization: who can view, edit, publish or
 * approve on a site, a collection or one entry, beyond their role.
 */

import { Button, Input, LayerDialog, Select } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	fetchAccessGrants,
	fetchOrganizationCollections,
	grantAccess,
	revokeAccess,
	type AccessGrant,
	type OrganizationDetail,
} from "../../lib/api";
import { needsReauthentication } from "../../lib/api/api-tokens.js";
import { formatDate } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { DEFAULT_PAGE_SIZES, PagedDataTable, type PagedColumn } from "../PagedDataTable.js";
import { ReauthenticateDialog } from "../settings/ReauthenticateDialog.js";

const ALL_SITES = "";
const WHOLE_SITE = "";
const NO_ONE = "";
const ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

type ResourceKind = "site" | "collection" | "entry";

export const RELATIONS: Record<ResourceKind, string[]> = {
	site: ["viewer", "editor", "approver", "admin"],
	collection: ["viewer", "creator", "editor", "publisher", "deleter", "approver"],
	entry: ["viewer", "editor", "publisher", "deleter", "approver"],
};

/** The sign-in-again dialog, worded for changing access. */
export function AccessReauthenticateDialog(props: {
	open: boolean;
	onClose: () => void;
	onConfirmed: () => void;
}) {
	const { t } = useLingui();
	return (
		<ReauthenticateDialog
			{...props}
			reason={t`Changing extra access needs a sign-in from the last 5 minutes.`}
			providerHint={t`Signing in with a provider takes you back to the dashboard. Return to the company's Access tab and make the change within 5 minutes.`}
			fallbackHint={t`Sign out and sign in again, then make the change within 5 minutes.`}
		/>
	);
}

export function useRelationLabels(): Record<string, string> {
	const { t } = useLingui();
	return {
		viewer: t`Can view`,
		creator: t`Can create`,
		editor: t`Can edit`,
		deleter: t`Can delete`,
		publisher: t`Can publish`,
		approver: t`Can approve`,
		admin: t`Admin`,
		owner: t`Owner`,
		uploader: t`Can upload`,
		member: t`Member`,
		parent: t`Inside`,
	};
}

export function splitRef(ref: string): { type: string; id: string; relation?: string } {
	const colon = ref.indexOf(":");
	const rest = ref.slice(colon + 1);
	const hash = rest.indexOf("#");
	return hash === -1
		? { type: ref.slice(0, colon), id: rest }
		: { type: ref.slice(0, colon), id: rest.slice(0, hash), relation: rest.slice(hash + 1) };
}

export function AccessSection({ org }: { org: OrganizationDetail }) {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const relationLabels = useRelationLabels();
	const [siteId, setSiteId] = React.useState(ALL_SITES);
	const [pageSize, setPageSize] = React.useState<number>(DEFAULT_PAGE_SIZES[0]);
	const [cursors, setCursors] = React.useState<Array<string | undefined>>([undefined]);
	const [granting, setGranting] = React.useState(false);
	const [revoking, setRevoking] = React.useState<AccessGrant | null>(null);
	const [revokeSignIn, setRevokeSignIn] = React.useState<AccessGrant | null>(null);
	const cursor = cursors.at(-1);

	const grants = useQuery({
		queryKey: ["multisite", "access", org.id, siteId, pageSize, cursor],
		queryFn: () =>
			fetchAccessGrants(org.id, { siteId: siteId || undefined, cursor, limit: pageSize }),
	});
	const collections = useQuery({
		queryKey: ["multisite", "org-collections", org.id],
		queryFn: () => fetchOrganizationCollections(org.id),
	});
	const revoke = useMutation({
		mutationFn: (grant: AccessGrant) =>
			revokeAccess(org.id, {
				object: grant.object,
				relation: grant.relation,
				subject: grant.subject,
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite", "access", org.id] });
			setRevoking(null);
		},
		onError: (error, grant) => {
			if (needsReauthentication(error)) setRevokeSignIn(grant);
		},
	});

	const sites = new Map(org.sites.map((site) => [site.id, site]));
	const members = new Map(org.members.map((member) => [member.userId, member]));
	const teams = new Map((org.teams ?? []).map((team) => [team.id, team]));
	const collectionLabels = new Map(
		(collections.data ?? []).map((collection) => [collection.slug, collection.label]),
	);

	const describeResource = (ref: string): string => {
		const { type, id } = splitRef(ref);
		const [site, collection, entry] = id.split("/");
		const siteName = (site && sites.get(site)?.name) || site || "";
		const collectionName = (collection && collectionLabels.get(collection)) || collection || "";
		switch (type) {
			case "organization":
				return org.name;
			case "site":
				return siteName;
			case "collection":
				return t`${collectionName} on ${siteName}`;
			case "entry":
				return t`Entry ${entry ?? ""} in ${collectionName} on ${siteName}`;
			default:
				return ref;
		}
	};

	const describeSubject = (ref: string): string => {
		const { type, id } = splitRef(ref);
		if (type === "user") {
			const member = members.get(id);
			return member?.name || member?.email || id;
		}
		if (type === "team") return t`Team ${teams.get(id)?.name ?? id}`;
		return describeResource(ref);
	};

	const columns: PagedColumn<AccessGrant>[] = [
		{
			key: "who",
			label: t`Who`,
			render: (grant) => <span className="truncate">{describeSubject(grant.subject)}</span>,
			title: (grant) => describeSubject(grant.subject),
		},
		{
			key: "access",
			label: t`Access`,
			width: "9rem",
			render: (grant) => relationLabels[grant.relation] ?? grant.relation,
		},
		{
			key: "resource",
			label: t`Resource`,
			render: (grant) => <span className="truncate">{describeResource(grant.object)}</span>,
			title: (grant) => describeResource(grant.object),
		},
		{
			key: "granted",
			label: t`Granted`,
			width: "8rem",
			hideable: true,
			render: (grant) => formatDate(grant.createdAt, i18n.locale, { dateStyle: "medium" }),
		},
		{
			key: "actions",
			label: t`Actions`,
			width: "5.5rem",
			align: "end",
			render: (grant) => (
				<Button
					variant="ghost"
					size="sm"
					shape="square"
					aria-label={t`Remove access for ${describeSubject(grant.subject)}`}
					onClick={() => {
						revoke.reset();
						setRevoking(grant);
					}}
				>
					<Trash className="size-4 text-kumo-danger" />
				</Button>
			),
			title: () => undefined,
		},
	];

	const resetPages = () => setCursors([undefined]);
	const nextCursor = grants.data?.nextCursor;
	const siteItems = Object.fromEntries([
		[ALL_SITES, t`All sites`],
		...org.sites.map((site) => [site.id, site.name]),
	]);

	return (
		<>
			<PagedDataTable
				fill
				label={t`Access`}
				columns={columns}
				rows={grants.data?.items ?? []}
				rowKey={(grant) => `${grant.object}#${grant.relation}@${grant.subject}`}
				loading={grants.isLoading}
				preferencesKey="organization-access"
				pagination={{
					pageSize,
					onPageSizeChange: (size) => {
						setPageSize(size);
						resetPages();
					},
					...(cursors.length > 1
						? { onFirst: resetPages, onPrevious: () => setCursors(cursors.slice(0, -1)) }
						: {}),
					...(nextCursor ? { onNext: () => setCursors([...cursors, nextCursor]) } : {}),
				}}
				empty={
					grants.isError
						? getMutationError(grants.error)
						: t`No one has extra access yet. Give extra access to let a member or a team view, edit, publish or approve particular collections or entries.`
				}
				toolbar={
					<div className="flex flex-wrap items-end justify-between gap-2">
						<Select
							label={t`Site`}
							value={siteId}
							onValueChange={(next) => {
								setSiteId(next === null ? ALL_SITES : String(next));
								resetPages();
							}}
							items={siteItems}
						>
							<Select.Option value={ALL_SITES}>{t`All sites`}</Select.Option>
							{org.sites.map((site) => (
								<Select.Option key={site.id} value={site.id}>
									{site.name}
								</Select.Option>
							))}
						</Select>
						<Button icon={<Plus />} onClick={() => setGranting(true)}>
							{t`Give extra access`}
						</Button>
					</div>
				}
			/>
			<GrantDialog
				org={org}
				open={granting}
				initialSiteId={siteId}
				collections={collections.data ?? []}
				onClose={() => setGranting(false)}
			/>
			<ConfirmDialog
				open={revoking !== null}
				onClose={() => setRevoking(null)}
				title={t`Remove access?`}
				description={
					revoking
						? t`${describeSubject(revoking.subject)} loses "${relationLabels[revoking.relation] ?? revoking.relation}" on ${describeResource(revoking.object)} from their next request. Their role stays.`
						: ""
				}
				confirmLabel={t`Remove`}
				pendingLabel={t`Removing...`}
				isPending={revoke.isPending}
				error={needsReauthentication(revoke.error) ? null : revoke.error}
				onConfirm={() => revoking && revoke.mutate(revoking)}
			/>
			<AccessReauthenticateDialog
				open={revokeSignIn !== null}
				onClose={() => {
					setRevokeSignIn(null);
					revoke.reset();
				}}
				onConfirmed={() => {
					const grant = revokeSignIn;
					setRevokeSignIn(null);
					if (grant) revoke.mutate(grant);
				}}
			/>
		</>
	);
}

function GrantDialog({
	org,
	open,
	initialSiteId,
	collections,
	onClose,
}: {
	org: OrganizationDetail;
	open: boolean;
	initialSiteId: string;
	collections: Array<{ slug: string; label: string; siteIds: string[] }>;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const relationLabels = useRelationLabels();
	const formId = React.useId();
	const activeSites = org.sites.filter((site) => site.status === "active");
	const [siteId, setSiteId] = React.useState("");
	const [collection, setCollection] = React.useState(WHOLE_SITE);
	const [entryId, setEntryId] = React.useState("");
	const [relation, setRelation] = React.useState("editor");
	const [subject, setSubject] = React.useState(NO_ONE);
	const [awaitingSignIn, setAwaitingSignIn] = React.useState(false);
	const mutation = useMutation({
		mutationFn: () => grantAccess(org.id, { object: objectRef(), relation, subject }),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite", "access", org.id] });
			onClose();
		},
		onError: (error) => {
			if (needsReauthentication(error)) setAwaitingSignIn(true);
		},
	});
	React.useEffect(() => {
		if (!open) return;
		setSiteId(initialSiteId || activeSites[0]?.id || "");
		setCollection(WHOLE_SITE);
		setEntryId("");
		setRelation("editor");
		setSubject(NO_ONE);
		mutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open]);

	const kind: ResourceKind = !collection ? "site" : entryId.trim() ? "entry" : "collection";
	const relations = RELATIONS[kind];
	const entryValid = !entryId.trim() || ENTRY_ID.test(entryId.trim());
	const siteCollections = collections.filter((item) => item.siteIds.includes(siteId));

	function objectRef(): string {
		if (kind === "site") return `site:${siteId}`;
		if (kind === "collection") return `collection:${siteId}/${collection}`;
		return `entry:${siteId}/${collection}/${entryId.trim()}`;
	}

	const ready =
		Boolean(siteId && subject) && relations.includes(relation) && entryValid && !mutation.isPending;

	const siteItems = Object.fromEntries(activeSites.map((site) => [site.id, site.name]));
	const collectionItems = Object.fromEntries([
		[WHOLE_SITE, t`The whole site`],
		...siteCollections.map((item) => [item.slug, item.label]),
	]);
	const relationItems = Object.fromEntries(
		relations.map((value) => [value, relationLabels[value] ?? value]),
	);
	const people = org.members.map((member) => ({
		value: `user:${member.userId}`,
		label: member.name || member.email,
	}));
	const teamOptions = (org.teams ?? []).map((team) => ({
		value: `team:${team.id}#member`,
		label: t`Team ${team.name}`,
	}));
	const subjectItems = Object.fromEntries([
		[NO_ONE, t`Choose a member or a team`],
		...[...teamOptions, ...people].map((option) => [option.value, option.label]),
	]);

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Give extra access`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`Access adds to a member's role on the resource and everything inside it. It never takes access away.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (ready) mutation.mutate();
						}}
					>
						<Select
							label={t`Who`}
							value={subject}
							onValueChange={(next) => setSubject(next === null ? NO_ONE : String(next))}
							items={subjectItems}
						>
							<Select.Option value={NO_ONE}>{t`Choose a member or a team`}</Select.Option>
							{[...teamOptions, ...people].map((option) => (
								<Select.Option key={option.value} value={option.value}>
									{option.label}
								</Select.Option>
							))}
						</Select>
						<Select
							label={t`Site`}
							value={siteId}
							onValueChange={(next) => {
								setSiteId(next === null ? "" : String(next));
								setCollection(WHOLE_SITE);
							}}
							items={siteItems}
						>
							{activeSites.map((site) => (
								<Select.Option key={site.id} value={site.id}>
									{site.name}
								</Select.Option>
							))}
						</Select>
						<Select
							label={t`Collection`}
							value={collection}
							onValueChange={(next) => setCollection(next === null ? WHOLE_SITE : String(next))}
							items={collectionItems}
						>
							<Select.Option value={WHOLE_SITE}>{t`The whole site`}</Select.Option>
							{siteCollections.map((item) => (
								<Select.Option key={item.slug} value={item.slug}>
									{item.label}
								</Select.Option>
							))}
						</Select>
						{collection && (
							<Input
								dir="ltr"
								label={t`Entry ID`}
								description={t`Optional. Leave empty for the whole collection.`}
								value={entryId}
								error={entryValid ? undefined : t`Use the entry's ID, such as 01JABCDEF.`}
								onChange={(event) => setEntryId(event.target.value)}
							/>
						)}
						<Select
							label={t`Access`}
							value={relations.includes(relation) ? relation : relations[0]}
							onValueChange={(next) => setRelation(next === null ? "editor" : String(next))}
							items={relationItems}
						>
							{relations.map((value) => (
								<Select.Option key={value} value={value}>
									{relationLabels[value] ?? value}
								</Select.Option>
							))}
						</Select>
						<DialogError
							message={
								needsReauthentication(mutation.error) ? null : getMutationError(mutation.error)
							}
						/>
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={!ready}>
						{mutation.isPending ? t`Granting...` : t`Give extra access`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
			<AccessReauthenticateDialog
				open={awaitingSignIn}
				onClose={() => {
					setAwaitingSignIn(false);
					mutation.reset();
				}}
				onConfirmed={() => {
					setAwaitingSignIn(false);
					mutation.mutate();
				}}
			/>
		</LayerDialog.Root>
	);
}
