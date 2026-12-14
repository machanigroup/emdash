/**
 * The plugin store's settings for the deployment admin: the GitHub token, the
 * repositories the store reads, which plugins are listed, and which sites run
 * each of them.
 */

import {
	Badge,
	Banner,
	Button,
	Input,
	Loader,
	Switch,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowClockwise, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	addStoreRepo,
	checkStoreReleases,
	fetchStoreOverview,
	installStorePlugin,
	removeStorePlugin,
	removeStoreRepo,
	removeStoreToken,
	saveStoreToken,
	setStoreApproval,
	type StoreItem,
	type StoreOverview,
} from "../../lib/api/plugin-store.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { getMutationError } from "../DialogError.js";
import { SettingRow, SettingsFrame, SettingsSection } from "../settings/SettingsLayout.js";
import {
	StoreAvailabilityBadges,
	StoreCheckStatus,
	StorePluginDetails,
	StorePluginHeading,
	StoreWhen,
} from "./StorePlugin.js";

const OVERVIEW_KEY = ["plugin-store", "overview"];

function useInvalidate() {
	const queryClient = useQueryClient();
	return () => queryClient.invalidateQueries({ queryKey: ["plugin-store"] });
}

function TokenSection({ token }: { token: StoreOverview["token"] }) {
	const { t } = useLingui();
	const invalidate = useInvalidate();
	const toast = useKumoToastManager();
	const [value, setValue] = React.useState("");
	const [confirmRemove, setConfirmRemove] = React.useState(false);
	const save = useMutation({
		mutationFn: () => saveStoreToken(value),
		onSuccess: () => {
			setValue("");
			void invalidate();
			toast.add({ title: t`Token saved` });
		},
	});
	const remove = useMutation({
		mutationFn: removeStoreToken,
		onSuccess: () => {
			setConfirmRemove(false);
			void invalidate();
		},
	});
	const inputId = React.useId();

	return (
		<SettingsSection
			title={t`GitHub access`}
			description={t`A fine-grained GitHub token with read-only access to Contents on the plugin repositories. It's stored encrypted, only the server uses it, and it's never shown again.`}
		>
			<SettingRow className="@container grid gap-3">
				<div className="flex min-w-0 flex-wrap items-center gap-2 text-sm leading-5">
					{token.configured ? (
						<>
							<Badge variant="success">{t`Token set`}</Badge>
							{token.updatedAt && (
								<span className="text-kumo-subtle">
									<StoreWhen at={token.updatedAt} />
									{token.updatedByName && (
										<>
											{" "}
											· <bdi>{token.updatedByName}</bdi>
										</>
									)}
								</span>
							)}
						</>
					) : (
						<Badge variant="warning">{t`No token`}</Badge>
					)}
				</div>
				<form
					className="flex min-w-0 flex-col gap-2 @md:flex-row @md:items-end"
					onSubmit={(event) => {
						event.preventDefault();
						if (value.trim()) save.mutate();
					}}
				>
					<div className="grid min-w-0 flex-1 gap-1.5">
						<label htmlFor={inputId} className="text-sm font-medium">
							{token.configured ? t`Replace the token` : t`Token`}
						</label>
						<Input
							id={inputId}
							type="password"
							autoComplete="off"
							spellCheck={false}
							dir="ltr"
							value={value}
							onChange={(event) => setValue(event.target.value)}
							placeholder="github_pat_..."
						/>
					</div>
					<div className="flex shrink-0 gap-2">
						<Button
							type="submit"
							variant="primary"
							disabled={!value.trim()}
							loading={save.isPending}
						>
							{t`Save token`}
						</Button>
						{token.configured && (
							<Button type="button" variant="secondary" onClick={() => setConfirmRemove(true)}>
								{t`Remove`}
							</Button>
						)}
					</div>
				</form>
				{save.error && <Banner variant="error" description={getMutationError(save.error)} />}
			</SettingRow>
			<ConfirmDialog
				open={confirmRemove}
				onClose={() => setConfirmRemove(false)}
				title={t`Remove the GitHub token?`}
				description={t`The store stops checking for new releases until a token is set again. Installed plugins keep running.`}
				confirmLabel={t`Remove token`}
				pendingLabel={t`Removing...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => remove.mutate()}
			/>
		</SettingsSection>
	);
}

function ReposSection({ repos }: { repos: StoreOverview["repos"] }) {
	const { t } = useLingui();
	const invalidate = useInvalidate();
	const [repo, setRepo] = React.useState("");
	const [removing, setRemoving] = React.useState<string | null>(null);
	const add = useMutation({
		mutationFn: () => addStoreRepo(repo),
		onSuccess: () => {
			setRepo("");
			void invalidate();
		},
	});
	const remove = useMutation({
		mutationFn: (name: string) => removeStoreRepo(name),
		onSuccess: () => {
			setRemoving(null);
			void invalidate();
		},
	});
	const inputId = React.useId();

	return (
		<SettingsSection
			title={t`Repositories`}
			description={t`The store reads releases tagged <slug>@<version> from these repositories only.`}
		>
			{repos.map((item) => (
				<SettingRow key={item.repo} className="flex min-w-0 items-center justify-between gap-3">
					<span className="min-w-0 break-all text-sm font-medium leading-5">
						<bdi>{item.repo}</bdi>
					</span>
					<Button
						variant="ghost"
						shape="square"
						icon={<Trash />}
						aria-label={t`Remove ${item.repo}`}
						onClick={() => setRemoving(item.repo)}
					/>
				</SettingRow>
			))}
			<SettingRow className="@container">
				<form
					className="flex min-w-0 flex-col gap-2 @md:flex-row @md:items-end"
					onSubmit={(event) => {
						event.preventDefault();
						if (repo.trim()) add.mutate();
					}}
				>
					<div className="grid min-w-0 flex-1 gap-1.5">
						<label htmlFor={inputId} className="text-sm font-medium">
							{t`Add a repository`}
						</label>
						<Input
							id={inputId}
							dir="ltr"
							spellCheck={false}
							value={repo}
							onChange={(event) => setRepo(event.target.value)}
							placeholder="owner/name"
						/>
					</div>
					<Button type="submit" variant="secondary" disabled={!repo.trim()} loading={add.isPending}>
						{t`Add`}
					</Button>
				</form>
				{add.error && (
					<Banner className="mt-3" variant="error" description={getMutationError(add.error)} />
				)}
			</SettingRow>
			<ConfirmDialog
				open={removing !== null}
				onClose={() => setRemoving(null)}
				title={t`Remove ${removing ?? ""}?`}
				description={t`Its plugins leave the store. Sites that installed them keep running them.`}
				confirmLabel={t`Remove`}
				pendingLabel={t`Removing...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => removing && remove.mutate(removing)}
			/>
		</SettingsSection>
	);
}

function SiteInstallRow({ item, site }: { item: StoreItem; site: StoreOverview["sites"][number] }) {
	const { t } = useLingui();
	const invalidate = useInvalidate();
	const status = site.plugins[item.slug];
	const change = useMutation({
		mutationFn: (install: boolean) =>
			install ? installStorePlugin(site.id, item.slug) : removeStorePlugin(site.id, item.slug),
		onSuccess: () => invalidate(),
	});
	const active = site.status === "active";
	return (
		<li className="flex min-w-0 items-center justify-between gap-3 py-2">
			<div className="grid min-w-0 gap-0.5">
				<span className="min-w-0 break-words text-sm font-medium leading-5">{site.name}</span>
				<span className="min-w-0 break-words text-xs leading-4 text-kumo-subtle">
					{site.orgName}
				</span>
				{change.error && (
					<span className="text-xs leading-4 text-kumo-danger">
						{getMutationError(change.error)}
					</span>
				)}
			</div>
			<div className="flex shrink-0 items-center gap-2">
				{!active ? (
					<Badge variant="neutral">{t`Disabled`}</Badge>
				) : status?.installed ? (
					<>
						<Badge variant="success">{t`Installed`}</Badge>
						<Button
							size="sm"
							variant="secondary"
							loading={change.isPending}
							onClick={() => change.mutate(false)}
							aria-label={t`Remove ${item.name} from ${site.name}`}
						>
							{t`Remove`}
						</Button>
					</>
				) : (
					<Button
						size="sm"
						variant="primary"
						disabled={!item.approved || !!item.error}
						loading={change.isPending}
						onClick={() => change.mutate(true)}
						aria-label={t`Install ${item.name} on ${site.name}`}
					>
						{t`Install`}
					</Button>
				)}
			</div>
		</li>
	);
}

function ListingRow({ item, sites }: { item: StoreItem; sites: StoreOverview["sites"] }) {
	const { t } = useLingui();
	const invalidate = useInvalidate();
	const approve = useMutation({
		mutationFn: (approved: boolean) => setStoreApproval(item.slug, approved),
		onSuccess: () => invalidate(),
	});
	const installedOn = sites.filter((site) => site.plugins[item.slug]?.installed).length;
	return (
		<SettingRow className="@container grid min-w-0 gap-4">
			<div className="flex min-w-0 flex-col gap-3 @lg:flex-row @lg:items-start @lg:justify-between">
				<StorePluginHeading item={item} installedVersion={item.builtInVersion}>
					<StoreAvailabilityBadges item={item} />
				</StorePluginHeading>
				<label className="flex shrink-0 items-center gap-2 text-sm font-medium">
					<Switch
						checked={item.approved}
						disabled={approve.isPending || (!!item.error && !item.approved)}
						onCheckedChange={(checked) => approve.mutate(checked)}
					/>
					{t`Listed`}
				</label>
			</div>
			{approve.error && <Banner variant="error" description={getMutationError(approve.error)} />}
			<StorePluginDetails item={item} />
			<div className="grid gap-1">
				<p className="text-xs font-medium leading-4 text-kumo-subtle">
					{t`Sites (${installedOn} of ${sites.length} installed)`}
				</p>
				<ul className="divide-y divide-kumo-line">
					{sites.map((site) => (
						<SiteInstallRow key={site.id} item={item} site={site} />
					))}
				</ul>
			</div>
		</SettingRow>
	);
}

export function DeploymentPluginStorePage({ tabs }: { tabs?: React.ReactNode } = {}) {
	const { t } = useLingui();
	const invalidate = useInvalidate();
	const overview = useQuery({ queryKey: OVERVIEW_KEY, queryFn: fetchStoreOverview });
	const check = useMutation({
		mutationFn: () => checkStoreReleases(),
		onSuccess: () => invalidate(),
	});
	const data = overview.data;

	return (
		<SettingsFrame
			title={tabs ? t`Plugins` : t`Plugin store`}
			description={t`Choose where the store reads plugins from and which plugins sites can install. Company admins install approved plugins on their own site.`}
			actions={
				<Button
					variant="secondary"
					icon={<ArrowClockwise />}
					loading={check.isPending}
					disabled={!data?.token.configured}
					onClick={() => check.mutate()}
				>
					{t`Check for updates`}
				</Button>
			}
		>
			{tabs}
			{overview.isLoading && (
				<div className="flex justify-center py-12">
					<Loader />
				</div>
			)}
			{overview.error && <Banner variant="error" description={getMutationError(overview.error)} />}
			{data && (
				<div className="grid gap-8">
					{check.error && <Banner variant="error" description={getMutationError(check.error)} />}
					<TokenSection token={data.token} />
					<ReposSection repos={data.repos} />
					<SettingsSection
						title={t`Plugins`}
						description={t`Plugins found in the repositories' releases. Listed plugins appear in every site's plugin store.`}
					>
						<SettingRow>
							<StoreCheckStatus check={data.lastCheck} />
						</SettingRow>
						{data.items.length === 0 ? (
							<SettingRow>
								<p className="text-sm leading-5 text-kumo-subtle">
									{t`No plugins found yet. Add a repository and a token, then check for updates.`}
								</p>
							</SettingRow>
						) : (
							data.items.map((item) => (
								<ListingRow key={item.slug} item={item} sites={data.sites} />
							))
						)}
					</SettingsSection>
				</div>
			)}
		</SettingsFrame>
	);
}
