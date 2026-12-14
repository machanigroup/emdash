/**
 * One organization of a multi-site deployment: its sites, and extra access
 * when the deployment turns it on. Its people live on the Users page.
 */

import {
	Badge,
	Banner,
	Button,
	Input,
	InputArea,
	LayerDialog,
	Loader,
	Select,
	Switch,
	Tabs,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowSquareOut, Pencil, Plus } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	ApiResponseError,
	createSite,
	createSiteSignInLink,
	fetchOrganization,
	fetchSiteRefs,
	importSiteAccounts,
	renameOrganization,
	switchToSite,
	updateSite,
	type OrganizationDetail,
	type OrganizationSite,
} from "../../lib/api";
import { useListUrlState, useLoadedPages, type ListUrlState } from "../../lib/list-url-state.js";
import { useBreadcrumbLabel } from "../AdminBreadcrumbs.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { PagedDataTable, type PagedColumn } from "../PagedDataTable.js";
import { SettingsFrame } from "../settings/SettingsLayout.js";
import { FILTER_CONTROL_CLASS, FILTER_CONTROL_SIZE, TableToolbarSearch } from "../TableToolbar.js";
import { AccessSection } from "./AccessSection.js";
import {
	HostnamesField,
	SiteLanguagesField,
	SiteLogoField,
	type HostnameConflict,
} from "./SiteSettingsFields.js";
import { slugFromName } from "./slug.js";

const HOSTNAME_SEPARATORS = /[\s,]+/;

function parseHostnames(text: string): string[] {
	return text
		.split(HOSTNAME_SEPARATORS)
		.map((hostname) => hostname.trim().toLowerCase())
		.filter(Boolean);
}

/** The hostnames a refused site save reported as taken. */
function hostnameConflicts(error: unknown): HostnameConflict[] {
	if (!(error instanceof ApiResponseError) || error.code !== "HOSTNAME_TAKEN") return [];
	const conflicts = error.details?.conflicts;
	if (!Array.isArray(conflicts)) return [];
	return conflicts.flatMap((conflict: unknown) => {
		if (typeof conflict !== "object" || conflict === null) return [];
		const hostname: unknown = Reflect.get(conflict, "hostname");
		const siteName: unknown = Reflect.get(conflict, "siteName");
		if (typeof hostname !== "string") return [];
		return [{ hostname, siteName: typeof siteName === "string" ? siteName : null }];
	});
}

function useOrgQueryKey(orgId: string) {
	return ["multisite", "org", orgId] as const;
}

/** Opens a site's own pages signed in, in a new tab. */
function useOpenSite() {
	const { t } = useLingui();
	const toastManager = useKumoToastManager();
	return async (site: OrganizationSite) => {
		const tab = window.open("about:blank", "_blank");
		try {
			const url = await createSiteSignInLink(site.id);
			if (tab) {
				tab.opener = null;
				tab.location.href = url;
			} else {
				window.location.assign(url);
			}
		} catch (error) {
			tab?.close();
			toastManager.add({
				title: t`Failed to open the site`,
				description: error instanceof Error ? error.message : undefined,
				variant: "error",
				timeout: 3000,
			});
		}
	};
}

export function OrganizationPage({ orgId }: { orgId: string }) {
	const { t, i18n } = useLingui();
	const state = useListUrlState();
	const queryKey = useOrgQueryKey(orgId);
	const {
		data: org,
		isLoading,
		error,
	} = useQuery({
		queryKey,
		queryFn: () => fetchOrganization(orgId),
	});
	const [renaming, setRenaming] = React.useState(false);
	useBreadcrumbLabel(org?.name ?? (isLoading ? undefined : t`Company`));

	if (isLoading) {
		return (
			<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
				<Loader size="sm" />
				<span>{t`Loading...`}</span>
			</div>
		);
	}
	if (error || !org) {
		return (
			<Banner
				variant="error"
				title={t`Failed to load company`}
				description={error instanceof Error ? error.message : undefined}
				role="alert"
			/>
		);
	}

	const requested = state.get("tab");
	const tab = requested === "access" && org.resourceAccess ? "access" : "sites";

	const showTab = (value: string) =>
		state.set({ tab: value === "sites" ? null : value, q: null, page: null }, { push: true });
	const tabOptions = [
		{ value: "sites", name: t`Sites`, count: org.sites.length as number | undefined },
		// People, invitations, teams and roles live on the Users page; this tab opens it.
		{ value: "members", name: t`People`, count: org.members.length as number | undefined },
		...(org.resourceAccess ? [{ value: "access", name: t`Extra access`, count: undefined }] : []),
	].map((option) => ({
		...option,
		text:
			option.count === undefined ? option.name : `${option.name} (${i18n.number(option.count)})`,
	}));
	const tabItems = tabOptions.map((option) => ({
		value: option.value,
		label: <TabLabel name={option.name} count={option.count} />,
	}));

	return (
		<SettingsFrame
			width="full"
			title={org.name}
			description={t`A member's role here applies to every site in the company, unless a site gives them a different role.`}
			actions={
				org.canManageMembers ? (
					<Button variant="secondary" icon={<Pencil />} onClick={() => setRenaming(true)}>
						{t`Rename`}
					</Button>
				) : undefined
			}
		>
			<div className="@container">
				<Tabs
					variant="underline"
					className="mb-4 @max-md:hidden"
					value={tab}
					onValueChange={(value) => showTab(String(value))}
					tabs={tabItems}
				/>
				<div className="mb-4 hidden @max-md:block">
					<Select
						aria-label={t`Section`}
						value={tab}
						onValueChange={(value) => value !== null && showTab(String(value))}
						items={Object.fromEntries(tabOptions.map((option) => [option.value, option.text]))}
						className="min-h-10 w-full"
					>
						{tabOptions.map((option) => (
							<Select.Option key={option.value} value={option.value}>
								{option.text}
							</Select.Option>
						))}
					</Select>
				</div>
			</div>
			{tab === "access" && org.resourceAccess ? (
				<AccessSection org={org} />
			) : (
				<SitesSection org={org} state={state} />
			)}
			<RenameDialog org={org} open={renaming} onClose={() => setRenaming(false)} />
		</SettingsFrame>
	);
}

function RenameDialog({
	org,
	open,
	onClose,
}: {
	org: OrganizationDetail;
	open: boolean;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const [name, setName] = React.useState(org.name);
	const formId = React.useId();
	const mutation = useMutation({
		mutationFn: (next: string) => renameOrganization(org.id, next),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			onClose();
		},
	});
	React.useEffect(() => {
		if (open) {
			setName(org.name);
			mutation.reset();
		}
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open]);

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Rename company`}</LayerDialog.Title>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid grid-cols-1 gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (name.trim()) mutation.mutate(name.trim());
						}}
					>
						<Input
							label={t`Name`}
							value={name}
							required
							onChange={(e) => setName(e.target.value)}
						/>
						<DialogError message={getMutationError(mutation.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action
						type="submit"
						form={formId}
						disabled={!name.trim() || name.trim() === org.name || mutation.isPending}
					>
						{mutation.isPending ? t`Saving...` : t`Save`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

function matches(query: string, ...values: Array<string | null | undefined>) {
	const needle = query.trim().toLowerCase();
	return !needle || values.some((value) => value?.toLowerCase().includes(needle));
}

/**
 * A tab's name and its count. Where the tabs have less than 24rem (a phone), the count is only
 * read out, so the three tabs fit without scrolling sideways.
 */
function TabLabel({ name, count }: { name: string; count?: number }) {
	const { i18n } = useLingui();
	return (
		<>
			{name}
			{count !== undefined && <span className="ms-1 @max-sm:sr-only">({i18n.number(count)})</span>}
		</>
	);
}

/** Search and the section's main action, above a tab's table. */
function TableToolbar({
	label,
	state,
	action,
}: {
	label: string;
	state: ListUrlState;
	action?: React.ReactNode;
}) {
	return (
		<>
			<div role="search" className="flex min-w-40 flex-1 sm:max-w-80">
				<TableToolbarSearch
					className="w-full sm:w-full"
					aria-label={label}
					placeholder={label}
					value={state.get("q")}
					onChange={(event) => state.set({ q: event.target.value, page: null })}
				/>
			</div>
			<div className="flex-1" />
			{action}
		</>
	);
}

function SitesSection({ org, state }: { org: OrganizationDetail; state: ListUrlState }) {
	const { t } = useLingui();
	const openSite = useOpenSite();
	const [adding, setAdding] = React.useState(false);
	const [editing, setEditing] = React.useState<OrganizationSite | null>(null);
	const query = state.get("q");
	const filtered = org.sites.filter((site) =>
		matches(query, site.name, site.slug, ...site.hostnames),
	);
	const { rows, pagination } = useLoadedPages({ state, rows: filtered });

	const columns: PagedColumn<OrganizationSite>[] = [
		{
			key: "name",
			label: t`Site`,
			render: (site) => (
				<span className="flex min-w-0 items-center gap-2">
					<span className="truncate" dir="auto" title={site.name}>
						{site.name}
					</span>
					{site.status === "disabled" && <Badge variant="neutral">{t`Disabled`}</Badge>}
				</span>
			),
			title: (site) => site.name,
		},
		{
			key: "domains",
			label: t`Domains`,
			hideable: true,
			render: (site) =>
				site.hostnames.length > 0 ? (
					<bdi dir="ltr">{site.hostnames.join(", ")}</bdi>
				) : (
					<span className="text-kumo-subtle">{t`No domain yet`}</span>
				),
			title: (site) => site.hostnames.join(", ") || undefined,
		},
		{
			key: "actions",
			label: t`Actions`,
			width: "8.5rem",
			align: "end",
			render: (site) => (
				<span className="inline-flex items-center gap-1">
					{site.status === "active" && (
						<>
							<Button variant="secondary" size="sm" onClick={() => switchToSite(site.id)}>
								{t`Manage`}
							</Button>
							{site.url && (
								<Button
									variant="ghost"
									size="sm"
									shape="square"
									aria-label={t`View ${site.name}`}
									onClick={() => void openSite(site)}
								>
									<ArrowSquareOut className="size-4 rtl:-scale-x-100" />
								</Button>
							)}
						</>
					)}
				</span>
			),
			title: () => undefined,
		},
	];

	return (
		<>
			<PagedDataTable
				fill
				label={t`Sites`}
				columns={columns}
				rows={rows}
				rowKey={(site) => site.id}
				card={(site) => (
					<div className="grid min-w-0 gap-1.5">
						<span className="flex min-w-0 items-center gap-2">
							<span
								dir="auto"
								className="min-w-0 truncate font-medium text-kumo-default"
								title={site.name}
							>
								{site.name}
							</span>
							{site.status === "disabled" && <Badge variant="neutral">{t`Disabled`}</Badge>}
						</span>
						<span
							className="block min-w-0 truncate text-xs text-kumo-subtle"
							title={site.hostnames.join(", ") || undefined}
						>
							{site.hostnames.length > 0 ? (
								<bdi dir="ltr">{site.hostnames.join(", ")}</bdi>
							) : (
								t`No domain yet`
							)}
						</span>
						{site.status === "active" && (
							<span className="flex items-center gap-1 pt-1">
								<Button
									variant="secondary"
									size="sm"
									className="min-h-10"
									onClick={() => switchToSite(site.id)}
								>
									{t`Manage`}
								</Button>
								{site.url && (
									<Button
										variant="ghost"
										size="sm"
										shape="square"
										className="min-h-10 min-w-10"
										aria-label={t`View ${site.name}`}
										onClick={() => void openSite(site)}
									>
										<ArrowSquareOut className="size-4 rtl:-scale-x-100" />
									</Button>
								)}
							</span>
						)}
					</div>
				)}
				preferencesKey="organization-sites"
				onRowOpen={org.canManageSites ? setEditing : undefined}
				openLabel={(site) => t`Edit ${site.name}`}
				selectedKey={editing?.id ?? null}
				pagination={pagination}
				empty={
					query
						? t`No sites match.`
						: org.canManageSites
							? t`No sites yet. Add one to start publishing.`
							: t`No sites yet. A Group admin can add them.`
				}
				toolbar={
					<TableToolbar
						label={t`Search sites`}
						state={state}
						action={
							org.canManageSites ? (
								<Button
									size={FILTER_CONTROL_SIZE}
									className={FILTER_CONTROL_CLASS}
									icon={<Plus />}
									onClick={() => setAdding(true)}
								>
									{t`Add site`}
								</Button>
							) : undefined
						}
					/>
				}
			/>
			{org.canManageSites && (
				<>
					<AddSiteDialog org={org} open={adding} onClose={() => setAdding(false)} />
					<EditSiteDialog org={org} site={editing} onClose={() => setEditing(null)} />
				</>
			)}
		</>
	);
}

function AddSiteDialog({
	org,
	open,
	onClose,
}: {
	org: OrganizationDetail;
	open: boolean;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const formId = React.useId();
	const [name, setName] = React.useState("");
	const [slug, setSlug] = React.useState("");
	const [slugEdited, setSlugEdited] = React.useState(false);
	const [hostnames, setHostnames] = React.useState("");
	const [databaseRef, setDatabaseRef] = React.useState("");
	const [storageRef, setStorageRef] = React.useState("default");
	const { data: refs } = useQuery({
		queryKey: ["multisite", "refs"],
		queryFn: fetchSiteRefs,
		enabled: open,
	});
	const mutation = useMutation({
		mutationFn: () =>
			createSite(org.id, {
				name: name.trim(),
				slug,
				hostnames: parseHostnames(hostnames),
				databaseRef,
				storageRef,
			}),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			toastManager.add({ title: t`Site added`, variant: "success", timeout: 3000 });
			onClose();
		},
	});
	React.useEffect(() => {
		if (!open) return;
		setName("");
		setSlug("");
		setSlugEdited(false);
		setHostnames("");
		setDatabaseRef("");
		setStorageRef("default");
		mutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open]);

	const ready = name.trim() && slug && databaseRef;
	const databaseItems = Object.fromEntries((refs?.databases ?? []).map((ref) => [ref, ref]));
	const storageItems = Object.fromEntries((refs?.storages ?? []).map((ref) => [ref, ref]));

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Add site`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`The site gets its own content and media, kept in the database and storage you choose. You can add its domain now or later.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid grid-cols-1 gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (ready && !mutation.isPending) mutation.mutate();
						}}
					>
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
							value={slug}
							required
							onChange={(event) => {
								setSlugEdited(true);
								setSlug(event.target.value);
							}}
						/>
						<InputArea
							dir="ltr"
							label={t`Hostnames`}
							description={t`Optional. One per line; the first is the site's main address. Point each domain at this deployment.`}
							placeholder="www.example.com"
							value={hostnames}
							rows={3}
							onChange={(event) => setHostnames(event.target.value)}
						/>
						<Select
							label={t`Database`}
							value={databaseRef || null}
							onValueChange={(value) => value !== null && setDatabaseRef(String(value))}
							items={databaseItems}
						>
							{(refs?.databases ?? []).map((ref) => (
								<Select.Option key={ref} value={ref}>
									<bdi dir="ltr">{ref}</bdi>
								</Select.Option>
							))}
						</Select>
						<Select
							label={t`Media storage`}
							value={storageRef}
							onValueChange={(value) => value !== null && setStorageRef(String(value))}
							items={storageItems}
						>
							{(refs?.storages ?? []).map((ref) => (
								<Select.Option key={ref} value={ref}>
									<bdi dir="ltr">{ref}</bdi>
								</Select.Option>
							))}
						</Select>
						<DialogError message={getMutationError(mutation.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={!ready || mutation.isPending}>
						{mutation.isPending ? t`Adding...` : t`Add site`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

function EditSiteDialog({
	org,
	site,
	onClose,
}: {
	org: OrganizationDetail;
	site: OrganizationSite | null;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const formId = React.useId();
	const [name, setName] = React.useState("");
	const [hostnames, setHostnames] = React.useState<string[]>([]);
	const [locales, setLocales] = React.useState<string[] | null>(null);
	const [active, setActive] = React.useState(true);
	const toastManager = useKumoToastManager();
	const importMutation = useMutation({
		mutationFn: (siteId: string) => importSiteAccounts(siteId),
		onSuccess: ({ imported, linked, conflicts }) => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			toastManager.add({
				title: t`Imported ${imported} accounts, ${linked} already here`,
				description:
					conflicts.length > 0
						? t`Skipped because another account uses the email: ${conflicts.join(", ")}`
						: undefined,
				variant: conflicts.length > 0 ? "warning" : "success",
				timeout: 6000,
			});
		},
	});
	const mutation = useMutation({
		mutationFn: () => {
			if (!site) return Promise.resolve();
			return updateSite(site.id, {
				name: name.trim(),
				hostnames,
				status: active ? "active" : "disabled",
				...(org.contentLocales ? { locales } : {}),
			});
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			onClose();
		},
	});
	React.useEffect(() => {
		if (!site) return;
		setName(site.name);
		setHostnames(site.hostnames);
		setLocales(site.locales ?? null);
		setActive(site.status === "active");
		mutation.reset();
		importMutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when another site opens
	}, [site]);

	return (
		<LayerDialog.Root
			open={site !== null}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Edit ${site?.name ?? ""}`}</LayerDialog.Title>
				<LayerDialog.Description>{t`Part of ${org.name}.`}</LayerDialog.Description>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid grid-cols-1 gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (name.trim()) mutation.mutate();
						}}
					>
						<Input
							label={t`Name`}
							value={name}
							required
							onChange={(e) => setName(e.target.value)}
						/>
						{site?.status === "active" && <SiteLogoField site={site} />}
						<HostnamesField
							value={hostnames}
							onChange={setHostnames}
							conflicts={hostnameConflicts(mutation.error)}
						/>
						{org.contentLocales && (
							<SiteLanguagesField
								contentLocales={org.contentLocales}
								value={locales}
								onChange={setLocales}
							/>
						)}
						<Switch label={t`Site is online`} checked={active} onCheckedChange={setActive} />
						{!active && (
							<p className="text-sm text-kumo-subtle">
								{t`A site that isn't online answers every request with "Site not found", and nobody can manage it until it is back online.`}
							</p>
						)}
						{site?.status === "active" && (
							<div className="grid gap-2 border-t border-kumo-line pt-4">
								<p className="text-sm text-kumo-subtle">
									{t`Did this site have its own accounts before it joined? Import them so those people can sign in here, with the roles they had on the site.`}
								</p>
								<Button
									variant="secondary"
									className="justify-self-start"
									disabled={importMutation.isPending}
									onClick={() => site && importMutation.mutate(site.id)}
								>
									{importMutation.isPending ? t`Importing...` : t`Import accounts`}
								</Button>
							</div>
						)}
						<DialogError message={getMutationError(mutation.error ?? importMutation.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={mutation.isPending}>
						{mutation.isPending ? t`Saving...` : t`Save`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

export default OrganizationPage;
