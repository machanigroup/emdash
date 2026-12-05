/**
 * One organization of a multi-site deployment: its sites, members, teams,
 * pending invitations, and members' roles on individual sites.
 */

import {
	Badge,
	Banner,
	Button,
	Checkbox,
	Input,
	InputArea,
	LayerDialog,
	LinkButton,
	Loader,
	Select,
	Switch,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	ArrowSquareOut,
	EnvelopeSimple,
	Eye,
	PaperPlaneTilt,
	Pencil,
	Plus,
	Trash,
	UserGear,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	ApiResponseError,
	addMember,
	cancelInvite,
	createSite,
	createSiteSignInLink,
	fetchInviteEmailPreview,
	fetchOrganization,
	fetchSiteRefs,
	importSiteAccounts,
	removeMember,
	renameOrganization,
	resendInvite,
	sendTestInviteEmail,
	setSiteRole,
	switchToSite,
	updateMemberRole,
	updateSite,
	type InviteEmailDelivery,
	type OrganizationDetail,
	type OrganizationMember,
	type OrganizationSite,
} from "../../lib/api";
import { useBreadcrumbLabel } from "../AdminBreadcrumbs.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { SettingRow, SettingsFrame, SettingsSection } from "../settings/SettingsLayout.js";
import { useRolesConfig } from "../users/useRolesConfig.js";
import {
	gmailComposeUrl,
	mailtoUrl,
	parseEmailList,
	rateLimitRetryAfter,
	type InviteResult,
} from "./invite-email.js";
import { RolesSection } from "./RolesSection.js";
import {
	HostnamesField,
	SiteLanguagesField,
	SiteLogoField,
	type HostnameConflict,
} from "./SiteSettingsFields.js";
import { slugFromName } from "./slug.js";
import { TeamsSection } from "./TeamsSection.js";

const ORG_ROLE_VALUE = "org";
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
	const { t } = useLingui();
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
	useBreadcrumbLabel(org?.name ?? (isLoading ? undefined : t`Organization`));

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
				title={t`Failed to load organization`}
				description={error instanceof Error ? error.message : undefined}
				role="alert"
			/>
		);
	}

	return (
		<SettingsFrame
			title={org.name}
			description={t`A member's role here applies to every site in the organization, unless a site gives them a different role.`}
			actions={
				org.canManageMembers ? (
					<Button variant="secondary" icon={<Pencil />} onClick={() => setRenaming(true)}>
						{t`Rename`}
					</Button>
				) : undefined
			}
		>
			<div className="grid grid-cols-1 gap-8">
				<SitesSection org={org} />
				<MembersSection org={org} />
				{org.teams && <TeamsSection org={org} />}
				{org.roles && <RolesSection org={org} />}
				{org.canManageMembers && org.invites.length > 0 && <InvitesSection org={org} />}
			</div>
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
				<LayerDialog.Title>{t`Rename organization`}</LayerDialog.Title>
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

function SitesSection({ org }: { org: OrganizationDetail }) {
	const { t } = useLingui();
	const openSite = useOpenSite();
	const [adding, setAdding] = React.useState(false);
	const [editing, setEditing] = React.useState<OrganizationSite | null>(null);

	return (
		<SettingsSection
			title={t`Sites`}
			actions={
				org.canManageSites ? (
					<Button icon={<Plus />} onClick={() => setAdding(true)}>
						{t`Add site`}
					</Button>
				) : undefined
			}
		>
			{org.sites.length > 0 ? (
				org.sites.map((site) => (
					<SettingRow key={site.id} className="@container">
						<div className="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
							<div className="min-w-0">
								<div className="flex items-center gap-2 text-sm font-medium">
									<span className="truncate">{site.name}</span>
									{site.status === "disabled" && <Badge variant="neutral">{t`Disabled`}</Badge>}
								</div>
								<div className="truncate text-sm text-kumo-subtle">
									{site.hostnames.length > 0 ? (
										<bdi dir="ltr">{site.hostnames.join(", ")}</bdi>
									) : (
										t`No domain yet`
									)}
								</div>
							</div>
							<div className="flex shrink-0 items-center gap-1 self-end @md:self-center">
								{site.status === "active" && (
									<>
										<Button variant="secondary" size="sm" onClick={() => switchToSite(site.id)}>
											{t`Manage`}
										</Button>
										{site.url && (
											<Button
												variant="ghost"
												shape="square"
												aria-label={t`View ${site.name}`}
												onClick={() => void openSite(site)}
											>
												<ArrowSquareOut className="size-4 rtl:-scale-x-100" />
											</Button>
										)}
									</>
								)}
								{org.canManageSites && (
									<Button
										variant="ghost"
										shape="square"
										aria-label={t`Edit ${site.name}`}
										onClick={() => setEditing(site)}
									>
										<Pencil className="size-4" />
									</Button>
								)}
							</div>
						</div>
					</SettingRow>
				))
			) : (
				<SettingRow className="py-8 text-center text-sm text-kumo-subtle">
					{org.canManageSites
						? t`No sites yet. Add one to start publishing.`
						: t`No sites yet. A deployment Admin can add them.`}
				</SettingRow>
			)}
			{org.canManageSites && (
				<>
					<AddSiteDialog org={org} open={adding} onClose={() => setAdding(false)} />
					<EditSiteDialog org={org} site={editing} onClose={() => setEditing(null)} />
				</>
			)}
		</SettingsSection>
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

function RoleSelect({
	label,
	value,
	onChange,
	disabled,
	allowOrgRole = false,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
	allowOrgRole?: boolean;
}) {
	const { t } = useLingui();
	const { roles } = useRolesConfig();
	const items = Object.fromEntries([
		...(allowOrgRole ? [[ORG_ROLE_VALUE, t`Organization role`]] : []),
		...roles.map((role) => [String(role.value), role.label]),
	]);
	return (
		<Select
			size="sm"
			aria-label={label}
			value={value}
			onValueChange={(next) => next !== null && onChange(String(next))}
			items={items}
			disabled={disabled}
		>
			{allowOrgRole && <Select.Option value={ORG_ROLE_VALUE}>{t`Organization role`}</Select.Option>}
			{roles.map((role) => (
				<Select.Option key={role.value} value={String(role.value)}>
					{role.label}
				</Select.Option>
			))}
		</Select>
	);
}

function MembersSection({ org }: { org: OrganizationDetail }) {
	const { t } = useLingui();
	const { getRoleLabel } = useRolesConfig();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [adding, setAdding] = React.useState(false);
	const [removing, setRemoving] = React.useState<OrganizationMember | null>(null);
	const [siteRolesFor, setSiteRolesFor] = React.useState<OrganizationMember | null>(null);

	const roleMutation = useMutation({
		mutationFn: ({ userId, role }: { userId: string; role: number }) =>
			updateMemberRole(org.id, userId, role),
		onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["multisite"] }),
		onError: (error) =>
			toastManager.add({
				title: t`Failed to change role`,
				description: error instanceof Error ? error.message : undefined,
				variant: "error",
				timeout: 4000,
			}),
	});
	const removeMutation = useMutation({
		mutationFn: (userId: string) => removeMember(org.id, userId),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			setRemoving(null);
		},
	});

	return (
		<SettingsSection
			title={t`Members`}
			actions={
				org.canManageMembers ? (
					<Button icon={<Plus />} onClick={() => setAdding(true)}>
						{t`Add member`}
					</Button>
				) : undefined
			}
		>
			{org.members.map((member) => {
				const label = member.name || member.email || member.userId;
				return (
					<SettingRow key={member.userId} className="@container">
						<div className="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
							<div className="min-w-0">
								<div className="truncate text-sm font-medium">{label}</div>
								{member.email && (
									<div className="truncate text-sm text-kumo-subtle">
										<bdi dir="ltr">{member.email}</bdi>
									</div>
								)}
								{member.siteRoles.length > 0 && (
									<div className="text-sm text-kumo-subtle">
										{plural(member.siteRoles.length, {
											one: "Different role on # site",
											other: "Different role on # sites",
										})}
									</div>
								)}
							</div>
							<div className="flex shrink-0 items-center gap-1 self-end @md:self-center">
								{org.canManageMembers ? (
									<>
										<RoleSelect
											label={t`Role of ${label}`}
											value={String(member.role)}
											disabled={roleMutation.isPending}
											onChange={(value) =>
												roleMutation.mutate({ userId: member.userId, role: Number(value) })
											}
										/>
										{org.sites.length > 0 && (
											<Button
												variant="ghost"
												shape="square"
												aria-label={t`Site roles of ${label}`}
												onClick={() => setSiteRolesFor(member)}
											>
												<UserGear className="size-4" />
											</Button>
										)}
										<Button
											variant="ghost"
											shape="square"
											aria-label={t`Remove ${label}`}
											onClick={() => {
												removeMutation.reset();
												setRemoving(member);
											}}
										>
											<Trash className="size-4 text-kumo-danger" />
										</Button>
									</>
								) : (
									<Badge variant="neutral">{getRoleLabel(member.role)}</Badge>
								)}
							</div>
						</div>
					</SettingRow>
				);
			})}
			{org.canManageMembers && (
				<>
					<AddMemberDialog org={org} open={adding} onClose={() => setAdding(false)} />
					<SiteRolesDialog org={org} member={siteRolesFor} onClose={() => setSiteRolesFor(null)} />
					<ConfirmDialog
						open={removing !== null}
						onClose={() => setRemoving(null)}
						title={t`Remove member?`}
						description={t`${removing?.name || removing?.email || ""} loses access to every site in ${org.name}, including any API tokens they created there.`}
						confirmLabel={t`Remove`}
						pendingLabel={t`Removing...`}
						isPending={removeMutation.isPending}
						error={removeMutation.error}
						onConfirm={() => removing && removeMutation.mutate(removing.userId)}
					/>
				</>
			)}
		</SettingsSection>
	);
}

/** Resolves after `seconds`. */
function wait(seconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

/** Tries a rate-limited request this many times before reporting it failed. */
const RATE_LIMIT_ATTEMPTS = 5;

function AddMemberDialog({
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
	const formId = React.useId();
	const [emails, setEmails] = React.useState("");
	const [role, setRole] = React.useState("30");
	const [teamIds, setTeamIds] = React.useState<ReadonlySet<string>>(new Set());
	const teams = org.teams ?? [];
	const [results, setResults] = React.useState<InviteResult[] | null>(null);
	const [subject, setSubject] = React.useState("");
	const [message, setMessage] = React.useState("");
	const [copied, setCopied] = React.useState<string | null>(null);
	const [previewing, setPreviewing] = React.useState(false);
	const [progress, setProgress] = React.useState<{
		done: number;
		total: number;
		waiting: boolean;
	} | null>(null);
	const parsed = parseEmailList(emails);
	const adminUrl = `${window.location.origin}/_emdash/admin`;
	const emailing = org.inviteEmail === true;

	const mutation = useMutation({
		mutationFn: async () => {
			const done: InviteResult[] = [];
			const total = parsed.valid.length;
			setProgress({ done: 0, total, waiting: false });
			for (const email of parsed.valid) {
				for (let attempt = 1; ; attempt++) {
					try {
						// oxlint-disable-next-line no-await-in-loop -- one request at a time keeps the order and the server's rate limits
						const result = await addMember(org.id, {
							email,
							role: Number(role),
							...(teamIds.size > 0 ? { teamIds: [...teamIds] } : {}),
						});
						done.push({ email, ...result });
						break;
					} catch (error) {
						const retryAfter = rateLimitRetryAfter(error);
						if (retryAfter !== null && attempt < RATE_LIMIT_ATTEMPTS) {
							setProgress({ done: done.length, total, waiting: true });
							// oxlint-disable-next-line no-await-in-loop -- the queue waits for the organization's email limit
							await wait(retryAfter);
							setProgress({ done: done.length, total, waiting: false });
							continue;
						}
						done.push({
							email,
							status: "failed",
							error: getMutationError(error) ?? t`Couldn't add this address`,
						});
						break;
					}
				}
				setProgress({ done: done.length, total, waiting: false });
			}
			return done;
		},
		onSuccess: (done) => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			setSubject(t`You're invited to ${org.name}'s website`);
			setMessage(
				t`Hello,

You've been invited to help manage ${org.name}'s website.

1. Go to ${adminUrl}
2. Choose "Sign in with Google" and use the email address this message was sent to.

If you have any trouble, reply to this email.`,
			);
			setResults(done);
		},
		onSettled: () => setProgress(null),
	});
	React.useEffect(() => {
		if (!open) return;
		setEmails("");
		setRole("30");
		setTeamIds(new Set());
		setResults(null);
		setCopied(null);
		setPreviewing(false);
		mutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open]);

	const recipients =
		results
			?.filter((r) => r.status !== "failed" && r.emailDelivery !== "sent")
			.map((r) => r.email) ?? [];
	const allEmailed = results !== null && recipients.length === 0 && emailing;
	const copy = (text: string, key: string) =>
		void navigator.clipboard.writeText(text).then(() => setCopied(key));

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>
					{results ? (allEmailed ? t`Invitations sent` : t`Send the invitation`) : t`Add members`}
				</LayerDialog.Title>
				<LayerDialog.Description>
					{results
						? allEmailed
							? t`Each person got their own email with a link to accept. They sign in using the address it was sent to.`
							: emailing
								? t`Some emails didn't go out. Send those people the invitation from your own email, or resend it later from Pending invitations.`
								: t`Write the invitation once and send it to everyone from your own email. Each person signs in with Google using the address it was sent to.`
						: emailing
							? t`Add one address or many. Each person gets their own invitation email; people without an account are invited to create one and join ${org.name}.`
							: t`Add one address or many. People without an account are invited to create one and join ${org.name}.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					{results ? (
						<div className="grid grid-cols-1 gap-4">
							<InviteResultList results={results} copied={copied} onCopy={copy} />
							{recipients.length > 0 && (
								<div className="grid gap-3">
									<Input
										label={t`Subject`}
										value={subject}
										onChange={(e) => setSubject(e.target.value)}
									/>
									<InputArea
										label={t`Message`}
										value={message}
										rows={8}
										onChange={(e) => setMessage(e.target.value)}
									/>
									<div className="flex flex-wrap gap-2">
										<LinkButton
											href={gmailComposeUrl(recipients, subject, message)}
											external
											variant="primary"
											icon={<EnvelopeSimple aria-hidden="true" />}
										>
											{t`Open in Gmail`}
										</LinkButton>
										<LinkButton href={mailtoUrl(recipients, subject, message)} variant="secondary">
											{t`Open in email app`}
										</LinkButton>
										<Button
											variant="secondary"
											onClick={() => copy(`${subject}\n\n${message}`, "message")}
										>
											{copied === "message" ? t`Copied` : t`Copy message`}
										</Button>
									</div>
								</div>
							)}
						</div>
					) : (
						<form
							id={formId}
							noValidate
							className="grid grid-cols-1 gap-4"
							onSubmit={(event) => {
								event.preventDefault();
								if (parsed.valid.length && !parsed.invalid.length && !mutation.isPending)
									mutation.mutate();
							}}
						>
							<InputArea
								dir="ltr"
								label={t`Email addresses`}
								description={t`One per line, or separated by commas.`}
								value={emails}
								rows={4}
								required
								onChange={(event) => setEmails(event.target.value)}
								error={
									parsed.invalid.length
										? t`Not an email address: ${parsed.invalid.join(", ")}`
										: undefined
								}
							/>
							<div className="grid gap-1.5">
								<span className="text-sm font-medium">{t`Role`}</span>
								<RoleSelect label={t`Role`} value={role} onChange={setRole} />
							</div>
							{teams.length > 0 && (
								<fieldset className="grid gap-2">
									<legend className="mb-1.5 text-sm font-medium">{t`Teams`}</legend>
									<p className="text-sm text-kumo-subtle">
										{t`Optional. Someone invited joins these teams when they accept.`}
									</p>
									<div className="grid gap-2 sm:grid-cols-2">
										{teams.map((team) => (
											<Checkbox
												key={team.id}
												label={team.name}
												checked={teamIds.has(team.id)}
												onCheckedChange={(checked) =>
													setTeamIds((current) => {
														const next = new Set(current);
														if (checked) next.add(team.id);
														else next.delete(team.id);
														return next;
													})
												}
											/>
										))}
									</div>
								</fieldset>
							)}
							{emailing && (
								<div className="grid gap-3">
									<Button
										variant="secondary"
										className="justify-self-start"
										icon={<Eye aria-hidden="true" />}
										aria-expanded={previewing}
										onClick={() => setPreviewing((value) => !value)}
									>
										{previewing ? t`Hide email preview` : t`Preview email`}
									</Button>
									{previewing && (
										<InviteEmailPreviewPanel
											orgId={org.id}
											role={Number(role)}
											email={parsed.valid[0]}
										/>
									)}
								</div>
							)}
							{progress && (
								<p role="status" className="text-sm text-kumo-subtle">
									{progress.waiting
										? t`Sent ${progress.done} of ${progress.total}. Waiting a minute to stay within the email limit...`
										: t`Adding ${progress.done + 1} of ${progress.total}...`}
								</p>
							)}
						</form>
					)}
				</LayerDialog.Body>
				{results ? (
					<LayerDialog.Actions dismissLabel={t`Done`}>
						<LayerDialog.Action
							key="add-more"
							onClick={() => {
								setResults(null);
								setEmails("");
								setCopied(null);
								setPreviewing(false);
								mutation.reset();
							}}
						>
							{t`Add more`}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				) : (
					<LayerDialog.Actions dismissLabel={t`Cancel`}>
						<LayerDialog.Action
							type="submit"
							form={formId}
							disabled={!parsed.valid.length || parsed.invalid.length > 0 || mutation.isPending}
						>
							{mutation.isPending
								? t`Adding...`
								: emailing
									? plural(parsed.valid.length, {
											one: "Add and email # person",
											other: "Add and email # people",
										})
									: plural(parsed.valid.length, { one: "Add # member", other: "Add # members" })}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				)}
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

/** What happened to each address: added or invited, and whether their email went out. */
export function InviteResultList({
	results,
	copied,
	onCopy,
}: {
	results: InviteResult[];
	copied: string | null;
	onCopy: (text: string, key: string) => void;
}) {
	const { t } = useLingui();
	const notSentReason = (delivery: InviteEmailDelivery) =>
		delivery === "daily_limit"
			? t`Today's email limit is reached. Resend the invitation tomorrow.`
			: delivery === "rate_limited"
				? t`Too many emails this minute. Resend the invitation in a minute.`
				: t`The email provider refused it.`;
	const label = (
		result: InviteResult,
	): { text: string; variant: "secondary" | "warning" | "destructive"; reason?: string } => {
		if (result.status === "failed") return { text: result.error ?? "", variant: "destructive" };
		if (result.emailDelivery === "sent") {
			return {
				text: result.status === "added" ? t`Added (email sent)` : t`Sent`,
				variant: "secondary",
			};
		}
		if (result.emailDelivery) {
			return {
				text: t`Not sent`,
				variant: "warning",
				reason: notSentReason(result.emailDelivery),
			};
		}
		return { text: result.status === "added" ? t`Added` : t`Invited`, variant: "secondary" };
	};
	return (
		<ul className="grid gap-2" aria-label={t`Results`}>
			{results.map((result) => {
				const { text, variant, reason } = label(result);
				return (
					<li key={result.email} className="grid gap-1 rounded-lg border border-kumo-line p-2.5">
						<div className="flex items-center justify-between gap-3">
							<span dir="ltr" className="truncate text-sm">
								{result.email}
							</span>
							<Badge variant={variant}>{text}</Badge>
						</div>
						{reason && <p className="text-sm text-kumo-subtle">{reason}</p>}
						{result.inviteUrl && (
							<div className="flex items-center gap-2">
								<code dir="ltr" className="min-w-0 flex-1 truncate text-xs text-kumo-subtle">
									{result.inviteUrl}
								</code>
								<Button
									variant="ghost"
									size="sm"
									onClick={() => onCopy(result.inviteUrl!, result.email)}
								>
									{copied === result.email ? t`Copied` : t`Copy link`}
								</Button>
							</div>
						)}
					</li>
				);
			})}
		</ul>
	);
}

/**
 * The invitation email for `role`, rendered by the server into a sandboxed frame that runs no scripts, with a button
 * that sends the signed-in admin a test copy.
 */
export function InviteEmailPreviewPanel({
	orgId,
	role,
	email,
}: {
	orgId: string;
	role: number;
	email?: string;
}) {
	const { t } = useLingui();
	const toastManager = useKumoToastManager();
	const { data, isLoading, error } = useQuery({
		queryKey: ["multisite", "org", orgId, "invite-email", role, email ?? ""],
		queryFn: () => fetchInviteEmailPreview(orgId, { role, email }),
	});
	const test = useMutation({
		mutationFn: () => sendTestInviteEmail(orgId, { role }),
		onSuccess: ({ to, emailDelivery }) =>
			toastManager.add(
				emailDelivery === "sent"
					? { title: t`Test email sent to ${to}`, variant: "success", timeout: 4000 }
					: {
							title: t`The test email wasn't sent`,
							description:
								emailDelivery === "failed"
									? t`The email provider refused it.`
									: t`The organization has reached its email limit. Try again later.`,
							variant: "warning",
							timeout: 6000,
						},
			),
		onError: (mutationError) =>
			toastManager.add({
				title: t`The test email wasn't sent`,
				description: getMutationError(mutationError),
				variant: "error",
				timeout: 6000,
			}),
	});

	if (isLoading) {
		return (
			<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
				<Loader size="sm" />
				<span>{t`Loading preview...`}</span>
			</div>
		);
	}
	if (error || !data) {
		return <DialogError message={getMutationError(error) ?? t`Failed to load the email preview`} />;
	}
	return (
		<div className="grid gap-2">
			<div className="text-sm">
				<span className="text-kumo-subtle">{t`Subject:`}</span>{" "}
				<span className="font-medium">{data.subject}</span>
			</div>
			<iframe
				title={t`Invitation email preview`}
				sandbox=""
				srcDoc={data.html}
				className="h-[28rem] w-full rounded-lg border border-kumo-line bg-white"
			/>
			{data.canSend && (
				<Button
					variant="secondary"
					className="justify-self-start"
					icon={<PaperPlaneTilt aria-hidden="true" />}
					disabled={test.isPending}
					onClick={() => test.mutate()}
				>
					{test.isPending ? t`Sending...` : t`Send me a test`}
				</Button>
			)}
		</div>
	);
}

function SiteRolesDialog({
	org,
	member,
	onClose,
}: {
	org: OrganizationDetail;
	member: OrganizationMember | null;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const mutation = useMutation({
		mutationFn: ({ siteId, role }: { siteId: string; role: number | null }) =>
			setSiteRole(siteId, member?.userId ?? "", role),
		onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["multisite"] }),
	});
	const current = member
		? (org.members.find((candidate) => candidate.userId === member.userId) ?? member)
		: null;
	const label = current?.name || current?.email || "";

	return (
		<LayerDialog.Root
			open={member !== null}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Site roles of ${label}`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`Give ${label} a different role on a site, or keep their organization role.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-3">
						{org.sites.map((site) => {
							const override = current?.siteRoles.find((siteRole) => siteRole.siteId === site.id);
							return (
								<div key={site.id} className="flex items-center justify-between gap-3">
									<span className="truncate text-sm">{site.name}</span>
									<RoleSelect
										label={t`Role on ${site.name}`}
										allowOrgRole
										disabled={mutation.isPending}
										value={override ? String(override.role) : ORG_ROLE_VALUE}
										onChange={(value) =>
											mutation.mutate({
												siteId: site.id,
												role: value === ORG_ROLE_VALUE ? null : Number(value),
											})
										}
									/>
								</div>
							);
						})}
						<DialogError message={getMutationError(mutation.error)} />
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions>
					<LayerDialog.Action onClick={onClose}>{t`Done`}</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

function InvitesSection({ org }: { org: OrganizationDetail }) {
	const { t, i18n } = useLingui();
	const teamNames = (ids: string[]) =>
		new Intl.ListFormat(i18n.locale, { style: "long", type: "conjunction" }).format(
			ids.flatMap((id) => org.teams?.find((team) => team.id === id)?.name ?? []),
		);
	const expiryDate = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" });
	const { getRoleLabel } = useRolesConfig();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [links, setLinks] = React.useState<Record<string, string>>({});
	const [copied, setCopied] = React.useState<string | null>(null);
	const mutation = useMutation({
		mutationFn: (email: string) => cancelInvite(org.id, email),
		onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["multisite"] }),
	});
	const resend = useMutation({
		mutationFn: (email: string) => resendInvite(org.id, email),
		onSuccess: (result) => {
			void queryClient.invalidateQueries({ queryKey: ["multisite"] });
			const inviteUrl = result.inviteUrl;
			if (inviteUrl) setLinks((current) => ({ ...current, [result.email]: inviteUrl }));
			const until = expiryDate.format(new Date(result.expiresAt));
			if (result.emailDelivery === "sent") {
				toastManager.add({
					title: t`Invitation sent to ${result.email}`,
					description: t`It now expires ${until}.`,
					variant: "success",
					timeout: 4000,
				});
			} else if (result.emailDelivery) {
				toastManager.add({
					title: t`Invitation renewed, but the email wasn't sent`,
					description:
						result.emailDelivery === "failed"
							? t`The email provider refused it. Copy the link and send it yourself.`
							: t`The organization has reached its email limit. Try again later, or copy the link and send it yourself.`,
					variant: "warning",
					timeout: 6000,
				});
			} else {
				toastManager.add({
					title: t`Invitation renewed until ${until}`,
					variant: "success",
					timeout: 4000,
				});
			}
		},
		onError: (error) =>
			toastManager.add({
				title: t`Failed to resend the invitation`,
				description:
					rateLimitRetryAfter(error) !== null
						? t`Too many emails this minute. Try again in a minute.`
						: getMutationError(error),
				variant: "error",
				timeout: 5000,
			}),
	});
	return (
		<SettingsSection
			title={t`Pending invitations`}
			description={t`These people join when they first sign in with the invited email. Invitations expire after 7 days; resend one to renew it for 7 more days.`}
		>
			{org.invites.map((invite) => (
				<SettingRow key={invite.email} className="@container">
					<div className="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between">
						<div className="min-w-0">
							<div className="truncate text-sm font-medium">
								<bdi dir="ltr">{invite.email}</bdi>
							</div>
							<div className="flex flex-wrap items-center gap-2 text-sm text-kumo-subtle">
								<span>{getRoleLabel(invite.role)}</span>
								{invite.teamIds && invite.teamIds.length > 0 && (
									<span>{t`Joins ${teamNames(invite.teamIds)}`}</span>
								)}
								{invite.expired ? (
									<Badge variant="warning">{t`Expired`}</Badge>
								) : invite.expiresAt ? (
									<span>{t`Expires ${expiryDate.format(new Date(invite.expiresAt))}`}</span>
								) : null}
							</div>
						</div>
						<div className="flex shrink-0 items-center gap-1 self-end @md:self-center">
							<Button
								variant="secondary"
								size="sm"
								disabled={resend.isPending}
								onClick={() => resend.mutate(invite.email)}
							>
								{resend.isPending && resend.variables === invite.email
									? t`Sending...`
									: t`Resend invitation`}
							</Button>
							<Button
								variant="ghost"
								size="sm"
								disabled={mutation.isPending}
								onClick={() => mutation.mutate(invite.email)}
							>
								{t`Cancel invitation`}
							</Button>
						</div>
					</div>
					{links[invite.email] && (
						<div className="mt-2 flex items-center gap-2">
							<code dir="ltr" className="min-w-0 flex-1 truncate text-xs text-kumo-subtle">
								{links[invite.email]}
							</code>
							<Button
								variant="ghost"
								size="sm"
								onClick={() =>
									void navigator.clipboard
										.writeText(links[invite.email]!)
										.then(() => setCopied(invite.email))
								}
							>
								{copied === invite.email ? t`Copied` : t`Copy link`}
							</Button>
						</div>
					)}
				</SettingRow>
			))}
		</SettingsSection>
	);
}

export default OrganizationPage;
