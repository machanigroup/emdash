/**
 * API Tokens settings page
 *
 * Allows admins to list, create, and revoke Personal Access Tokens.
 */

import { Banner, Button, Checkbox, Input, Loader, Select, Tooltip } from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Copy, Eye, EyeSlash, Key, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { fetchManifest } from "../../lib/api";
import {
	fetchApiTokens,
	createApiToken,
	revokeApiToken,
	API_TOKEN_SCOPES,
	IT_DASHBOARD_PRESET,
	isDeploymentTokenScope,
	needsReauthentication,
	type ApiTokenCreateResult,
	type CreateApiTokenInput,
	type ApiTokenScopeValue,
} from "../../lib/api/api-tokens.js";
import { fetchPlugins } from "../../lib/api/plugins.js";
import { useListUrlState, useLoadedPages } from "../../lib/list-url-state.js";
import { parseTimestamp } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { PagedDataTable, type PagedColumn } from "../PagedDataTable.js";
import { ItDashboardTokens } from "./ItDashboardTokens.js";
import { ReauthenticateDialog } from "./ReauthenticateDialog.js";
import { SettingRow, SettingsFrame, SettingsSection } from "./SettingsLayout.js";

/** The table brings its own frame, so the section adds none around it. */
const TABLE_SECTION = "divide-y-0 overflow-visible rounded-none border-0 bg-transparent";

type ApiTokenRow = Awaited<ReturnType<typeof fetchApiTokens>>[number];

// =============================================================================
// Expiry options
// =============================================================================

const EXPIRY_OPTIONS = [
	{ value: "none", label: msg`No expiry` },
	{ value: "7d", label: msg`7 days` },
	{ value: "30d", label: msg`30 days` },
	{ value: "90d", label: msg`90 days` },
	{ value: "365d", label: msg`1 year` },
] as const;

/** Tokens with deployment scopes must expire within 90 days. */
export const DEPLOYMENT_EXPIRY_OPTIONS = EXPIRY_OPTIONS.filter((option) =>
	["7d", "30d", "90d"].includes(option.value),
);

export const API_TOKEN_SCOPE_VALUES: {
	scope: ApiTokenScopeValue;
	label: MessageDescriptor;
	description: MessageDescriptor;
}[] = [
	{
		scope: API_TOKEN_SCOPES.ContentRead,
		label: msg`Content Read`,
		description: msg`Read content entries`,
	},
	{
		scope: API_TOKEN_SCOPES.ContentWrite,
		label: msg`Content Write`,
		description: msg`Create, update, delete content`,
	},
	{
		scope: API_TOKEN_SCOPES.MediaRead,
		label: msg`Media Read`,
		description: msg`Read media files`,
	},
	{
		scope: API_TOKEN_SCOPES.MediaWrite,
		label: msg`Media Write`,
		description: msg`Upload and delete media`,
	},
	{
		scope: API_TOKEN_SCOPES.SchemaRead,
		label: msg`Schema Read`,
		description: msg`Read collection schemas`,
	},
	{
		scope: API_TOKEN_SCOPES.SchemaWrite,
		label: msg`Schema Write`,
		description: msg`Modify collection schemas`,
	},
	{
		scope: API_TOKEN_SCOPES.TaxonomiesManage,
		label: msg`Taxonomies Manage`,
		description: msg`Create, update, and delete taxonomy terms`,
	},
	{
		scope: API_TOKEN_SCOPES.MenusManage,
		label: msg`Menus Manage`,
		description: msg`Create, update, and delete navigation menus`,
	},
	{
		scope: API_TOKEN_SCOPES.SettingsRead,
		label: msg`Settings Read`,
		description: msg`Read site settings`,
	},
	{
		scope: API_TOKEN_SCOPES.SettingsManage,
		label: msg`Settings Manage`,
		description: msg`Update site settings`,
	},
	{
		scope: API_TOKEN_SCOPES.McpTools,
		label: msg`Plugin MCP Tools`,
		description: msg`Invoke MCP tools from all enabled plugins`,
	},
	{
		scope: API_TOKEN_SCOPES.TransferExport,
		label: msg`Site Export`,
		description: msg`Download a copy of the entire site, including drafts, media, settings, and author emails. Admin includes this; choose it instead of Admin to give an agent narrower access.`,
	},
	{
		scope: API_TOKEN_SCOPES.TransferAnalyze,
		label: msg`Site Import Analysis`,
		description: msg`Upload site packages and check whether they can be imported. Admin includes this; choose it instead of Admin to give an agent narrower access.`,
	},
	{
		scope: API_TOKEN_SCOPES.TransferExecute,
		label: msg`Site Import`,
		description: msg`Import a site package into this site while it is empty, overwriting its initial setup. Admin includes this; choose it instead of Admin to give an agent narrower access.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisiteRead,
		label: msg`Read sites, people and teams`,
		description: msg`Read sites, organizations, people, teams, roles, plugins and health. Deployment Admins only.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisiteSites,
		label: msg`Manage sites`,
		description: msg`Add sites and organizations, and change a site's name, hostnames, logo and status.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisitePeople,
		label: msg`Manage people and roles`,
		description: msg`Change members and their roles, invitations and custom roles, and sign people out.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisiteAccess,
		label: msg`Grant resource access`,
		description: msg`Give and take back access to sites, collections and entries. Not part of the IT dashboard preset.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisiteTeams,
		label: msg`Manage teams`,
		description: msg`Create, change and delete teams and their members.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisitePlugins,
		label: msg`Install and remove plugins`,
		description: msg`Install and remove plugins from the plugin store on a site.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisiteSettings,
		label: msg`Deployment settings`,
		description: msg`Change deployment settings such as the invitation email.`,
	},
	{
		scope: API_TOKEN_SCOPES.MultisiteWebhooks,
		label: msg`Webhooks`,
		description: msg`Read and retry webhook deliveries and change endpoints.`,
	},
	{
		scope: API_TOKEN_SCOPES.AuditRead,
		label: msg`Audit history`,
		description: msg`Read and export the audit history of every site.`,
	},
	{
		scope: API_TOKEN_SCOPES.Admin,
		label: msg`Admin`,
		description: msg`Full admin access`,
	},
];

/** The label a token list shows for a scope: its name on the form, a plugin's name, or the scope itself. */
export function apiTokenScopeLabel(
	scope: string,
	translate: (descriptor: MessageDescriptor) => string,
	pluginNames: ReadonlyMap<string, string> = new Map(),
): string {
	const row = API_TOKEN_SCOPE_VALUES.find((candidate) => candidate.scope === scope);
	if (row) return translate(row.label);
	return pluginNames.get(scope) ?? scope;
}

/** Wire scopes shown on the create-token form (contract-tested vs `API_TOKEN_SCOPES` and `@emdash-cms/auth`). */
export const API_TOKEN_SCOPE_FORM_SCOPES: readonly ApiTokenScopeValue[] =
	API_TOKEN_SCOPE_VALUES.map((row) => row.scope);

function computeExpiryDate(option: string): string | undefined {
	if (option === "none") return undefined;
	const days = parseInt(option, 10);
	if (Number.isNaN(days)) return undefined;
	const date = new Date();
	date.setDate(date.getDate() + days);
	return date.toISOString();
}

// =============================================================================
// Main component
// =============================================================================

/** A token's name with the prefix that identifies it. */
function tokenName(token: ApiTokenRow) {
	return (
		<span className="flex min-w-0 items-center gap-2">
			<span className="truncate font-medium">{token.name}</span>
			<code
				dir="ltr"
				className="shrink-0 rounded bg-kumo-tint px-1.5 py-0.5 font-mono text-[0.9em] text-kumo-subtle"
			>
				{token.prefix}...
			</code>
		</span>
	);
}

export function ApiTokenSettings() {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const [showCreateForm, setShowCreateForm] = React.useState(false);
	const [newToken, setNewToken] = React.useState<ApiTokenCreateResult | null>(null);
	const [tokenVisible, setTokenVisible] = React.useState(false);
	const [copied, setCopied] = React.useState(false);
	const [revokeConfirmId, setRevokeConfirmId] = React.useState<string | null>(null);
	const [awaitingSignIn, setAwaitingSignIn] = React.useState<CreateApiTokenInput | null>(null);

	const {
		data: tokens,
		isLoading,
		error: loadError,
	} = useQuery({
		queryKey: ["api-tokens"],
		queryFn: fetchApiTokens,
	});
	const listState = useListUrlState();
	const { rows: tokenRows, pagination: tokenPagination } = useLoadedPages({
		state: listState,
		rows: tokens ?? [],
	});
	const { data: plugins = [] } = useQuery({
		queryKey: ["plugins"],
		queryFn: fetchPlugins,
	});
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const multiSite = !!manifest?.multiSite;
	const pluginNames = new Map(plugins.map((plugin) => [`mcp:tools:${plugin.id}`, plugin.name]));
	const scopeLabel = (scope: string) =>
		apiTokenScopeLabel(scope, (descriptor) => t(descriptor), pluginNames);

	const createMutation = useMutation({
		mutationFn: createApiToken,
		onError: (error, input) => {
			if (needsReauthentication(error)) setAwaitingSignIn(input);
		},
		onSuccess: (result) => {
			setNewToken(result);
			setShowCreateForm(false);
			setTokenVisible(false);
			setCopied(false);
			void queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
		},
	});

	const revokeMutation = useMutation({
		mutationFn: revokeApiToken,
		onSuccess: () => {
			setRevokeConfirmId(null);
			void queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
		},
	});

	const copyTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	React.useEffect(() => {
		return () => {
			if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
		};
	}, []);

	const handleCopyToken = async () => {
		if (!newToken) return;
		try {
			await navigator.clipboard.writeText(newToken.token);
			setCopied(true);
			copyTimeoutRef.current = setTimeout(setCopied, 2000, false);
		} catch {
			// Clipboard API can fail in insecure contexts or when denied
		}
	};

	const expirySelectItems = React.useMemo(
		() => Object.fromEntries(EXPIRY_OPTIONS.map((o) => [o.value, t(o.label)])),
		[t],
	);
	const tokenToRevoke = tokens?.find((token) => token.id === revokeConfirmId);
	const revokeDescription = tokenToRevoke ? (
		<>
			{t(msg`Revoke token`)}: {tokenToRevoke.name}
		</>
	) : (
		t(msg`Revoke token`)
	);
	const formatDate = (value: string) => i18n.date(parseTimestamp(value), { dateStyle: "medium" });
	const scopesText = (token: ApiTokenRow) =>
		token.scopes.map((scope) => scopeLabel(scope)).join(", ");
	const revokeButton = (token: ApiTokenRow) => (
		<Button
			variant="ghost"
			shape="square"
			size="sm"
			onClick={() => {
				revokeMutation.reset();
				setRevokeConfirmId(token.id);
			}}
			aria-label={t`Revoke token ${token.name}`}
		>
			<Trash className="h-4 w-4 text-kumo-danger" />
		</Button>
	);
	const tokenColumns: PagedColumn<ApiTokenRow>[] = [
		{ key: "name", label: t`Name`, render: tokenName, title: (token) => token.name },
		{ key: "scopes", label: t(msg`Scopes`), render: scopesText, title: scopesText },
		{
			key: "created",
			label: t`Created`,
			width: "8rem",
			hideable: true,
			render: (token) => <span className="tabular-nums">{formatDate(token.createdAt)}</span>,
		},
		{
			key: "expiry",
			label: t(msg`Expiry`),
			width: "8rem",
			hideable: true,
			render: (token) =>
				token.expiresAt ? (
					<span className="tabular-nums">{formatDate(token.expiresAt)}</span>
				) : (
					<span className="text-kumo-subtle">{t`Never`}</span>
				),
		},
		{
			key: "lastUsed",
			label: t`Last used`,
			width: "8rem",
			hideable: true,
			render: (token) =>
				token.lastUsedAt ? (
					<span className="tabular-nums">{formatDate(token.lastUsedAt)}</span>
				) : (
					<span className="text-kumo-subtle">{t`Never`}</span>
				),
		},
		{
			key: "actions",
			label: t`Actions`,
			width: "4rem",
			align: "end",
			render: revokeButton,
		},
	];
	const tokenCard = (token: ApiTokenRow) => (
		<>
			<span className="flex min-w-0 items-center justify-between gap-2">
				{tokenName(token)}
				{revokeButton(token)}
			</span>
			<span className="min-w-0 truncate text-xs text-kumo-subtle">{scopesText(token)}</span>
			<span className="flex min-w-0 flex-wrap gap-x-3 text-xs text-kumo-subtle tabular-nums">
				<span>
					{t`Created`} {formatDate(token.createdAt)}
				</span>
				{token.expiresAt && (
					<span>
						{t(msg`Expiry`)} {formatDate(token.expiresAt)}
					</span>
				)}
			</span>
		</>
	);
	const title = t`API Tokens`;
	const description = t`Create personal access tokens for programmatic API access`;

	if (isLoading) {
		return (
			<SettingsFrame title={title} description={description}>
				<div
					className="flex items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-4 py-4 text-sm text-kumo-subtle"
					role="status"
				>
					<Loader size="sm" />
					<span>{t`Loading...`}</span>
				</div>
			</SettingsFrame>
		);
	}

	if (loadError && tokens === undefined) {
		return (
			<SettingsFrame title={title} description={description}>
				<Banner
					variant="error"
					title={t`An error occurred`}
					description={loadError instanceof Error ? loadError.message : t`An error occurred`}
					role="alert"
				/>
			</SettingsFrame>
		);
	}

	return (
		<SettingsFrame title={title} description={description}>
			<div className="grid gap-8">
				<SettingsSection
					title={t(msg`Create New Token`)}
					description={t`Create personal access tokens for programmatic API access`}
					actions={
						showCreateForm ? (
							<Button variant="ghost" size="sm" onClick={() => setShowCreateForm(false)}>
								{t`Cancel`}
							</Button>
						) : (
							<Button icon={<Plus />} onClick={() => setShowCreateForm(true)}>
								{t(msg`Create Token`)}
							</Button>
						)
					}
				>
					{newToken && (
						<SettingRow className="bg-kumo-success-tint">
							<div className="grid gap-4">
								<div className="flex items-start gap-3">
									<span
										className="flex h-5 shrink-0 items-center text-kumo-success"
										aria-hidden="true"
									>
										<Key className="h-5 w-5" />
									</span>
									<div className="min-w-0 flex-1">
										<p className="text-sm font-medium text-kumo-success">
											{t`Token created: ${newToken.info.name}`}
										</p>
										<p className="mt-0.5 text-sm leading-5 text-kumo-subtle">
											{t`Copy this token now — it won't be shown again.`}
										</p>
									</div>
									<Button
										variant="ghost"
										size="sm"
										className="shrink-0"
										onClick={() => setNewToken(null)}
									>
										{t`Dismiss`}
									</Button>
								</div>
								<div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:ps-8">
									<code
										dir="ltr"
										className="flex min-h-10 min-w-0 flex-1 select-all items-center overflow-hidden break-all rounded border border-kumo-line bg-kumo-base px-3 py-2 font-mono text-[0.9em] leading-5"
									>
										{tokenVisible ? newToken.token : "••••••••••••••••••••••••••••"}
									</code>
									<div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
										<Tooltip
											content={tokenVisible ? t`Hide token` : t`Show token`}
											render={
												<Button
													variant="ghost"
													shape="square"
													size="sm"
													onClick={() => setTokenVisible(!tokenVisible)}
													aria-label={tokenVisible ? t`Hide token` : t`Show token`}
													icon={tokenVisible ? <EyeSlash /> : <Eye />}
												/>
											}
										/>
										<Tooltip
											content={t`Copy token`}
											render={
												<Button
													variant="ghost"
													shape="square"
													size="sm"
													onClick={handleCopyToken}
													aria-label={t`Copy token`}
													icon={<Copy />}
												/>
											}
										/>
									</div>
								</div>
								{copied && (
									<p className="text-sm text-kumo-success sm:ps-8" role="status">
										{t`Copied to clipboard`}
									</p>
								)}
							</div>
						</SettingRow>
					)}
					{showCreateForm ? (
						<SettingRow>
							<CreateTokenForm
								expirySelectItems={expirySelectItems}
								isCreating={createMutation.isPending}
								error={
									createMutation.error && !needsReauthentication(createMutation.error)
										? createMutation.error.message
										: null
								}
								pluginScopes={plugins
									.filter((plugin) => (plugin.mcpTools?.length ?? 0) > 0)
									.map((plugin) => ({ scope: `mcp:tools:${plugin.id}`, name: plugin.name }))}
								multiSite={multiSite}
								onSubmit={(input) => createMutation.mutate(input)}
							/>
						</SettingRow>
					) : (
						!newToken && (
							<SettingRow className="text-sm leading-5 text-kumo-subtle">
								{t`Create personal access tokens for programmatic API access`}
							</SettingRow>
						)
					)}
				</SettingsSection>

				<SettingsSection title={t`API Tokens`} contentClassName={TABLE_SECTION}>
					<PagedDataTable
						label={t`API Tokens`}
						columns={tokenColumns}
						rows={tokenRows}
						rowKey={(token) => token.id}
						card={tokenCard}
						pagination={tokenPagination}
						preferencesKey="api-tokens"
						empty={t`No API tokens yet. Create one to get started.`}
					/>
				</SettingsSection>

				{multiSite && <ItDashboardTokens scopeLabel={scopeLabel} />}
				<ReauthenticateDialog
					open={awaitingSignIn !== null}
					onClose={() => {
						setAwaitingSignIn(null);
						createMutation.reset();
					}}
					onConfirmed={() => {
						const input = awaitingSignIn;
						setAwaitingSignIn(null);
						if (input) createMutation.mutate(input);
					}}
				/>
			</div>

			<ConfirmDialog
				open={revokeConfirmId !== null}
				onClose={() => {
					setRevokeConfirmId(null);
					revokeMutation.reset();
				}}
				title={t(msg`Revoke?`)}
				description={revokeDescription}
				confirmLabel={t(msg`Confirm`)}
				pendingLabel={t(msg`Revoking...`)}
				isPending={revokeMutation.isPending}
				error={revokeMutation.error}
				onConfirm={() => revokeConfirmId && revokeMutation.mutate(revokeConfirmId)}
			/>
		</SettingsFrame>
	);
}

// =============================================================================
// Create token form
// =============================================================================

interface CreateTokenFormProps {
	expirySelectItems: Record<string, string>;
	isCreating: boolean;
	error: string | null;
	pluginScopes: Array<{ scope: string; name: string }>;
	/** On a multi-site deployment, deployment scopes are given from the IT dashboard tokens section instead. */
	multiSite: boolean;
	onSubmit: (input: { name: string; scopes: string[]; expiresAt?: string }) => void;
}

function CreateTokenForm({
	expirySelectItems,
	isCreating,
	error,
	pluginScopes,
	multiSite,
	onSubmit,
}: CreateTokenFormProps) {
	const { t } = useLingui();
	const [name, setName] = React.useState("");
	const [selectedScopes, setSelectedScopes] = React.useState<Set<string>>(new Set());
	const [expiry, setExpiry] = React.useState("30d");
	const deploymentSelected = [...selectedScopes].some(isDeploymentTokenScope);
	const expiryOptions = deploymentSelected ? DEPLOYMENT_EXPIRY_OPTIONS : EXPIRY_OPTIONS;
	const scopeRows = multiSite
		? API_TOKEN_SCOPE_VALUES.filter((row) => !isDeploymentTokenScope(row.scope))
		: API_TOKEN_SCOPE_VALUES;

	React.useEffect(() => {
		if (
			deploymentSelected &&
			!DEPLOYMENT_EXPIRY_OPTIONS.some((option) => option.value === expiry)
		) {
			setExpiry("30d");
		}
	}, [deploymentSelected, expiry]);

	const applyItDashboardPreset = () => {
		setSelectedScopes(new Set(IT_DASHBOARD_PRESET.scopes));
		setExpiry(`${IT_DASHBOARD_PRESET.expiryDays}d`);
		if (!name.trim()) setName(t`mgneb desktop`);
	};

	const toggleScope = (scope: string) => {
		setSelectedScopes((prev) => {
			const next = new Set(prev);
			if (next.has(scope)) {
				next.delete(scope);
			} else {
				next.add(scope);
			}
			return next;
		});
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		onSubmit({
			name: name.trim(),
			scopes: [...selectedScopes],
			expiresAt: computeExpiryDate(expiry),
		});
	};

	const isValid = name.trim().length > 0 && selectedScopes.size > 0;

	return (
		<div className="grid gap-4">
			{error && (
				<Banner variant="error" title={t`An error occurred`} description={error} role="alert" />
			)}

			<form onSubmit={handleSubmit} className="grid gap-4">
				<Input
					label={t(msg`Token Name`)}
					value={name}
					onChange={(e) => setName(e.target.value)}
					placeholder={t(msg`e.g., CI/CD Pipeline`)}
					required
					autoFocus
				/>

				{!multiSite && (
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" variant="secondary" size="sm" onClick={applyItDashboardPreset}>
							{t`IT dashboard (mgneb desktop)`}
						</Button>
						<span className="text-sm text-kumo-subtle">
							{t`Selects the multi-site and audit scopes, for 30 days.`}
						</span>
					</div>
				)}

				<div className="grid gap-2">
					<div className="text-sm font-medium">{t(msg`Scopes`)}</div>
					<div className="grid gap-3">
						{scopeRows.map(({ scope, label, description }) => {
							return (
								<label key={scope} className="flex cursor-pointer items-start gap-2">
									<Checkbox
										checked={selectedScopes.has(scope)}
										onCheckedChange={() => toggleScope(scope)}
										aria-label={t(label)}
									/>
									<div className="min-w-0">
										<div className="text-sm font-medium">{t(label)}</div>
										<div className="text-sm leading-5 text-kumo-subtle">{t(description)}</div>
									</div>
								</label>
							);
						})}
						{pluginScopes.map((plugin) => (
							<label key={plugin.scope} className="flex cursor-pointer items-start gap-2">
								<Checkbox
									checked={selectedScopes.has(plugin.scope)}
									onCheckedChange={() => toggleScope(plugin.scope)}
									aria-label={t`Plugin tools: ${plugin.name}`}
								/>
								<div className="min-w-0">
									<div className="text-sm font-medium">{t`Plugin tools: ${plugin.name}`}</div>
									<div className="text-sm leading-5 text-kumo-subtle">
										{t`Invoke only this plugin's enabled MCP tools`}
									</div>
								</div>
							</label>
						))}
					</div>
				</div>

				<Select
					label={t(msg`Expiry`)}
					value={expiry}
					onValueChange={(v) => v !== null && setExpiry(v)}
					items={expirySelectItems}
				>
					{expiryOptions.map((option) => (
						<Select.Option key={option.value} value={option.value}>
							{t(option.label)}
						</Select.Option>
					))}
				</Select>

				<div className="flex flex-wrap gap-2 pt-2">
					<Button type="submit" disabled={!isValid || isCreating}>
						{isCreating ? t(msg`Creating...`) : t(msg`Create Token`)}
					</Button>
				</div>
			</form>
		</div>
	);
}
