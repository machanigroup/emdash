/**
 * Tokens for the IT dashboard (mgneb desktop) on the admin host of a
 * multi-site deployment. They hold the deployment scopes, live with the
 * control plane, expire within 90 days, and only Deployment Admins see this.
 */

import { Banner, Button, Input, Select, Tooltip } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Copy, Eye, EyeSlash, Key, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	CONSOLE_PRESET,
	createDeploymentToken,
	fetchDeploymentTokens,
	IT_DASHBOARD_PRESET,
	needsReauthentication,
	revokeDeploymentToken,
	type ApiTokenCreateResult,
	type CreateApiTokenInput,
} from "../../lib/api/api-tokens.js";
import { parseTimestamp } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { ReauthenticateDialog } from "./ReauthenticateDialog.js";
import { SettingRow, SettingsSection } from "./SettingsLayout.js";

const QUERY_KEY = ["multisite", "tokens"];
const EXPIRY_DAYS = ["7", "30", "90"] as const;

function expiresIn(days: number): string {
	const date = new Date();
	date.setDate(date.getDate() + days);
	return date.toISOString();
}

export interface ItDashboardTokensProps {
	/** The label to show for a scope instead of its identifier. */
	scopeLabel: (scope: string) => string;
}

export function ItDashboardTokens({ scopeLabel }: ItDashboardTokensProps) {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const [creating, setCreating] = React.useState(false);
	const [preset, setPreset] = React.useState<"it" | "console">("it");
	const presetScopes = preset === "console" ? CONSOLE_PRESET.scopes : IT_DASHBOARD_PRESET.scopes;
	const [name, setName] = React.useState("");
	const [days, setDays] = React.useState<string>(String(IT_DASHBOARD_PRESET.expiryDays));
	const [created, setCreated] = React.useState<ApiTokenCreateResult | null>(null);
	const [visible, setVisible] = React.useState(false);
	const [copied, setCopied] = React.useState(false);
	const [revokeId, setRevokeId] = React.useState<string | null>(null);
	const [awaitingSignIn, setAwaitingSignIn] = React.useState<Required<CreateApiTokenInput> | null>(
		null,
	);

	const tokens = useQuery({ queryKey: QUERY_KEY, queryFn: fetchDeploymentTokens, retry: false });
	const create = useMutation({
		mutationFn: createDeploymentToken,
		onError: (error, input) => {
			if (needsReauthentication(error)) setAwaitingSignIn(input);
		},
		onSuccess: (result) => {
			setCreated(result);
			setCreating(false);
			setVisible(false);
			setCopied(false);
			void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
		},
	});
	const revoke = useMutation({
		mutationFn: revokeDeploymentToken,
		onSuccess: () => {
			setRevokeId(null);
			void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
		},
	});

	// Not a Deployment Admin, or the deployment can't list them: nothing to show.
	if (tokens.isLoading || tokens.isError || tokens.data === null || tokens.data === undefined) {
		return null;
	}

	const dayItems = Object.fromEntries(EXPIRY_DAYS.map((value) => [value, t`${value} days`]));
	const toRevoke = tokens.data.find((token) => token.id === revokeId);

	const copy = async () => {
		if (!created) return;
		try {
			await navigator.clipboard.writeText(created.token);
			setCopied(true);
		} catch {
			// Clipboard access can be denied; the token can still be selected.
		}
	};

	return (
		<SettingsSection
			title={t`IT dashboard tokens`}
			description={t`Tokens for mgneb desktop to manage sites, people, teams, plugins and settings, and read the audit history. Only Deployment Admins can create them, and they expire within 90 days.`}
			actions={
				creating ? (
					<Button variant="ghost" size="sm" onClick={() => setCreating(false)}>
						{t`Cancel`}
					</Button>
				) : (
					<div className="flex flex-wrap gap-2">
						<Button
							variant="outline"
							icon={<Plus />}
							onClick={() => {
								create.reset();
								setPreset("console");
								setName(t`Console`);
								setDays(String(CONSOLE_PRESET.expiryDays));
								setCreating(true);
							}}
						>
							{t`Console`}
						</Button>
						<Button
							icon={<Plus />}
							onClick={() => {
								create.reset();
								setPreset("it");
								setName(t`mgneb desktop`);
								setDays(String(IT_DASHBOARD_PRESET.expiryDays));
								setCreating(true);
							}}
						>
							{t`IT dashboard (mgneb desktop)`}
						</Button>
					</div>
				)
			}
		>
			{created && (
				<SettingRow className="bg-kumo-success-tint">
					<div className="grid gap-3" data-testid="it-dashboard-token-created">
						<div className="flex items-start gap-3">
							<Key className="mt-0.5 h-5 w-5 shrink-0 text-kumo-success" aria-hidden="true" />
							<div className="min-w-0 flex-1">
								<p className="text-sm font-medium text-kumo-success">
									{t`Token created: ${created.info.name}`}
								</p>
								<p className="mt-0.5 text-sm leading-5 text-pretty text-kumo-subtle">
									{preset === "console"
										? t`Copy this token now. It won't be shown again. Paste it into Console. It is stored in your Keychain, never on disk.`
										: t`Copy this token now. It won't be shown again. Paste it into mgneb desktop. It is stored in your Keychain, never on disk.`}
								</p>
							</div>
							<Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
								{t`Dismiss`}
							</Button>
						</div>
						<div className="flex min-w-0 items-center gap-2 sm:ps-8">
							<code
								dir="ltr"
								className="flex min-h-10 min-w-0 flex-1 select-all items-center overflow-hidden break-all rounded border border-kumo-line bg-kumo-base px-3 py-2 font-mono text-[0.9em] leading-5"
							>
								{visible ? created.token : "••••••••••••••••••••••••••••"}
							</code>
							<Tooltip
								content={visible ? t`Hide token` : t`Show token`}
								render={
									<Button
										variant="ghost"
										shape="square"
										size="sm"
										onClick={() => setVisible(!visible)}
										aria-label={visible ? t`Hide token` : t`Show token`}
										icon={visible ? <EyeSlash /> : <Eye />}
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
										onClick={copy}
										aria-label={t`Copy token`}
										icon={<Copy />}
									/>
								}
							/>
						</div>
						{copied && (
							<p className="text-sm text-kumo-success sm:ps-8" role="status">
								{t`Copied to clipboard`}
							</p>
						)}
					</div>
				</SettingRow>
			)}
			{creating && (
				<SettingRow>
					<form
						className="grid gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							create.mutate({
								name: name.trim(),
								scopes: [...presetScopes],
								expiresAt: expiresIn(Number(days)),
							});
						}}
					>
						{create.error && !needsReauthentication(create.error) && (
							<Banner
								variant="error"
								title={t`An error occurred`}
								description={create.error.message}
								role="alert"
							/>
						)}
						<Input
							label={t`Token Name`}
							value={name}
							onChange={(event) => setName(event.target.value)}
							required
						/>
						<div className="grid gap-1 text-sm">
							<span className="font-medium">{t`Scopes`}</span>
							<span className="break-words text-kumo-subtle">
								{presetScopes.map((scope) => scopeLabel(scope)).join(", ")}
							</span>
						</div>
						<Select
							label={t`Expiry`}
							value={days}
							onValueChange={(value) => value !== null && setDays(value)}
							items={dayItems}
						>
							{EXPIRY_DAYS.map((value) => (
								<Select.Option key={value} value={value}>
									{dayItems[value]}
								</Select.Option>
							))}
						</Select>
						<div>
							<Button type="submit" disabled={!name.trim() || create.isPending}>
								{create.isPending ? t`Creating...` : t`Create Token`}
							</Button>
						</div>
					</form>
				</SettingRow>
			)}
			{tokens.data.length === 0 && !creating ? (
				<SettingRow className="text-sm text-kumo-subtle">{t`No IT dashboard tokens yet.`}</SettingRow>
			) : (
				tokens.data.map((token) => (
					<SettingRow key={token.id}>
						<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
							<div className="min-w-0 flex-1 text-sm">
								<p className="truncate font-medium">{token.name}</p>
								<p className="mt-1 break-words text-kumo-subtle">
									{token.scopes.map((scope) => scopeLabel(scope)).join(", ")}
								</p>
								<p className="mt-1 flex flex-wrap gap-x-4 text-kumo-subtle tabular-nums">
									<span>
										{t`Created`}{" "}
										{i18n.date(parseTimestamp(token.createdAt), { dateStyle: "medium" })}
									</span>
									{token.expiresAt && (
										<span>
											{t`Expiry`} {i18n.date(new Date(token.expiresAt), { dateStyle: "medium" })}
										</span>
									)}
									{token.lastUsedAt && (
										<span>
											{t`Last used`}{" "}
											{i18n.date(new Date(token.lastUsedAt), { dateStyle: "medium" })}
										</span>
									)}
								</p>
							</div>
							<Button
								variant="ghost"
								size="sm"
								icon={<Trash />}
								className="self-end text-kumo-danger sm:self-auto"
								onClick={() => {
									revoke.reset();
									setRevokeId(token.id);
								}}
								aria-label={t`Revoke token ${token.name}`}
							>
								{t`Revoke token`}
							</Button>
						</div>
					</SettingRow>
				))
			)}
			<ReauthenticateDialog
				open={awaitingSignIn !== null}
				onClose={() => {
					setAwaitingSignIn(null);
					create.reset();
				}}
				onConfirmed={() => {
					const input = awaitingSignIn;
					setAwaitingSignIn(null);
					if (input) create.mutate(input);
				}}
			/>
			<ConfirmDialog
				open={revokeId !== null}
				onClose={() => {
					setRevokeId(null);
					revoke.reset();
				}}
				title={t`Revoke?`}
				description={toRevoke ? t`Revoke token: ${toRevoke.name}` : t`Revoke token`}
				confirmLabel={t`Confirm`}
				pendingLabel={t`Revoking...`}
				isPending={revoke.isPending}
				error={revoke.error}
				onConfirm={() => revokeId && revoke.mutate(revokeId)}
			/>
		</SettingsSection>
	);
}
