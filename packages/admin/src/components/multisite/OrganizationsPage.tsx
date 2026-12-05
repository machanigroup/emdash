/**
 * Organizations of a multi-site deployment that the user belongs to, or every
 * organization for a deployment Admin.
 */

import { Badge, Banner, Button, Input, LayerDialog, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import {
	ClockCounterClockwise,
	Heartbeat,
	ImagesSquare,
	MagnifyingGlass,
	Plus,
} from "@phosphor-icons/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import * as React from "react";

import {
	createOrganization,
	fetchManifest,
	fetchOrganizationsPage,
	type OrganizationSummary,
} from "../../lib/api";
import { cursorQuery, useCursorPages, useListUrlState } from "../../lib/list-url-state.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { PagedDataTable, type PagedColumn } from "../PagedDataTable.js";
import { RouterLinkButton } from "../RouterLinkButton.js";
import { SettingsFrame } from "../settings/SettingsLayout.js";
import { useRolesConfig } from "../users/useRolesConfig.js";
import { slugFromName } from "./slug.js";

export function OrganizationsPage() {
	const { t, i18n } = useLingui();
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const groupLibrary = manifest?.multiSite?.groupLibrary === true;
	const { getRoleLabel } = useRolesConfig();
	const state = useListUrlState();
	const submitted = state.get("q");
	const [search, setSearch] = React.useState(submitted);
	React.useEffect(() => setSearch(submitted), [submitted]);
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const toastManager = useKumoToastManager();
	const [creating, setCreating] = React.useState(false);
	const [name, setName] = React.useState("");
	const [slug, setSlug] = React.useState("");
	const [slugEdited, setSlugEdited] = React.useState(false);
	const formId = React.useId();

	const { cursor, limit } = cursorQuery(state);
	const { data, isFetching, error } = useQuery({
		queryKey: ["multisite", "orgs", "page", submitted, cursor, limit],
		queryFn: () => fetchOrganizationsPage({ cursor, limit, search: submitted || undefined }),
		placeholderData: keepPreviousData,
	});
	const pagination = useCursorPages({
		state,
		listKey: `orgs|${submitted}`,
		nextCursor: data?.nextCursor,
		shown: data?.items.length ?? 0,
	});

	const createMutation = useMutation({
		mutationFn: (input: { name: string; slug: string }) => createOrganization(input),
		onSuccess: ({ id }) => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			setCreating(false);
			toastManager.add({ title: t`Organization created`, variant: "success", timeout: 3000 });
			void navigate({ to: "/organizations/$orgId", params: { orgId: id } });
		},
	});

	const title = t`Organizations`;
	const description = t`Organizations group sites and the people who work on them. A member's role in an organization applies to all of its sites.`;

	if (error) {
		return (
			<SettingsFrame title={title} description={description}>
				<Banner
					variant="error"
					title={t`Failed to load organizations`}
					description={error instanceof Error ? error.message : undefined}
					role="alert"
				/>
			</SettingsFrame>
		);
	}

	const openCreate = () => {
		createMutation.reset();
		setName("");
		setSlug("");
		setSlugEdited(false);
		setCreating(true);
	};

	const openOrganization = (org: OrganizationSummary) =>
		void navigate({ to: "/organizations/$orgId", params: { orgId: org.id } });

	const columns: PagedColumn<OrganizationSummary>[] = [
		{ key: "name", label: t`Name`, render: (org) => org.name },
		{
			key: "slug",
			label: t`Slug`,
			render: (org) => <bdi dir="ltr">{org.slug}</bdi>,
			title: (org) => org.slug,
			hideable: true,
		},
		{
			key: "sites",
			label: t`Sites`,
			width: "6rem",
			align: "end",
			render: (org) => i18n.number(org.siteCount),
		},
		{
			key: "members",
			label: t`Members`,
			width: "7rem",
			align: "end",
			render: (org) => i18n.number(org.memberCount),
			hideable: true,
		},
		{
			key: "role",
			label: t`Your role`,
			width: "9rem",
			render: (org) =>
				org.role !== null ? <Badge variant="neutral">{getRoleLabel(org.role)}</Badge> : null,
			title: (org) => (org.role !== null ? getRoleLabel(org.role) : undefined),
			hideable: true,
		},
	];

	const handleCreate = (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!name.trim() || !slug || createMutation.isPending) return;
		createMutation.mutate({ name: name.trim(), slug });
	};

	return (
		<SettingsFrame
			title={title}
			description={description}
			actions={
				data?.canCreate || data?.canMonitor || groupLibrary ? (
					<div className="flex flex-wrap gap-2">
						{groupLibrary && (
							<RouterLinkButton
								to="/organizations/group-library"
								variant="secondary"
								icon={<ImagesSquare />}
							>
								{t`Group library`}
							</RouterLinkButton>
						)}
						{data?.canMonitor && (
							<>
								<RouterLinkButton
									to="/organizations/health"
									variant="secondary"
									icon={<Heartbeat />}
								>
									{t`Site health`}
								</RouterLinkButton>
								<RouterLinkButton
									to="/organizations/audit"
									variant="secondary"
									icon={<ClockCounterClockwise />}
								>
									{t`Audit history`}
								</RouterLinkButton>
							</>
						)}
						{data?.canCreate && (
							<Button icon={<Plus />} onClick={openCreate}>
								{t`New organization`}
							</Button>
						)}
					</div>
				) : undefined
			}
		>
			<PagedDataTable
				fill
				label={t`Your organizations`}
				columns={columns}
				rows={data?.items ?? []}
				rowKey={(org) => org.id}
				loading={isFetching}
				preferencesKey="organizations"
				onRowOpen={openOrganization}
				openLabel={(org) => t`Open ${org.name}`}
				pagination={pagination}
				empty={
					submitted
						? t`No organizations match.`
						: data?.canCreate
							? t`No organizations yet. Create one to add sites and members.`
							: t`You aren't a member of any organization yet. Ask an organization Admin to add you.`
				}
				toolbar={
					<form
						role="search"
						className="flex min-w-0 flex-1 items-center gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							state.set({ q: search.trim(), cursor: null });
						}}
					>
						<Input
							size="sm"
							className="min-w-0 flex-1"
							aria-label={t`Search organizations`}
							placeholder={t`Name or slug`}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
						/>
						<Button type="submit" size="sm" variant="secondary" icon={<MagnifyingGlass />}>
							{t`Search`}
						</Button>
					</form>
				}
			/>

			<LayerDialog.Root
				open={creating}
				onOpenChange={(open) => !createMutation.isPending && setCreating(open)}
			>
				<LayerDialog.Content>
					<LayerDialog.Title>{t`New organization`}</LayerDialog.Title>
					<LayerDialog.Description>
						{t`You become the organization's Admin. Deployment Admins can then add its sites.`}
					</LayerDialog.Description>
					<LayerDialog.Body>
						<form id={formId} noValidate onSubmit={handleCreate} className="grid gap-4">
							<Input
								label={t`Name`}
								value={name}
								required
								onChange={(event) => {
									setName(event.target.value);
									if (!slugEdited) setSlug(slugFromName(event.target.value));
								}}
							/>
							<Input
								dir="ltr"
								label={t`Slug`}
								description={t`Lowercase letters, numbers, and hyphens.`}
								value={slug}
								required
								onChange={(event) => {
									setSlugEdited(true);
									setSlug(event.target.value);
								}}
							/>
							<DialogError message={getMutationError(createMutation.error)} />
						</form>
					</LayerDialog.Body>
					<LayerDialog.Actions dismissLabel={t`Cancel`}>
						<LayerDialog.Action
							type="submit"
							form={formId}
							disabled={!name.trim() || !slug || createMutation.isPending}
						>
							{createMutation.isPending ? t`Creating...` : t`Create organization`}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				</LayerDialog.Content>
			</LayerDialog.Root>
		</SettingsFrame>
	);
}

export default OrganizationsPage;
