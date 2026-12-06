/**
 * The plugin store for one site: the plugins the deployment admin approved,
 * with Install and Remove for the site's admins.
 */

import { Badge, Banner, Button, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowClockwise, GearSix, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { fetchManifest } from "../../lib/api/client.js";
import {
	checkStoreReleases,
	fetchSiteStore,
	installStorePlugin,
	removeStorePlugin,
	type SiteStoreItem,
} from "../../lib/api/plugin-store.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { getMutationError } from "../DialogError.js";
import { RouterLinkButton } from "../RouterLinkButton.js";
import { SettingsFrame } from "../settings/SettingsLayout.js";
import {
	StoreAvailabilityBadges,
	StoreCheckStatus,
	StorePluginDetails,
	StorePluginHeading,
} from "./StorePlugin.js";

/**
 * Removes a store plugin from a site after asking. It sits on the Plugins page's Installed tab, so
 * the Store tab only installs.
 */
export function StoreRemoveButton({
	siteId,
	siteName,
	slug,
	name,
}: {
	siteId: string;
	siteName: string;
	slug: string;
	name: string;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toast = useKumoToastManager();
	const [confirmRemove, setConfirmRemove] = React.useState(false);
	const remove = useMutation({
		mutationFn: () => removeStorePlugin(siteId, slug),
		onSuccess: () => {
			setConfirmRemove(false);
			void queryClient.invalidateQueries({ queryKey: ["plugin-store"] });
			void queryClient.invalidateQueries({ queryKey: ["plugins"] });
			void queryClient.invalidateQueries({ queryKey: ["manifest"] });
			toast.add({ title: t`${name} removed from ${siteName}` });
		},
	});
	return (
		<>
			<Button
				variant="ghost"
				className="text-kumo-danger hover:text-kumo-danger"
				icon={<Trash />}
				onClick={() => setConfirmRemove(true)}
			>
				{t`Remove from this site`}
			</Button>
			<ConfirmDialog
				open={confirmRemove}
				onClose={() => {
					setConfirmRemove(false);
					remove.reset();
				}}
				title={t`Remove ${name}?`}
				description={t`It stops running on ${siteName}. Its stored data stays, so installing it again picks up where it left off.`}
				confirmLabel={t`Remove`}
				pendingLabel={t`Removing...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => remove.mutate()}
			/>
		</>
	);
}

function StoreItemCard({
	item,
	siteId,
	siteName,
}: {
	item: SiteStoreItem;
	siteId: string;
	siteName: string;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toast = useKumoToastManager();

	const install = useMutation({
		mutationFn: () => installStorePlugin(siteId, item.slug),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["plugin-store"] });
			void queryClient.invalidateQueries({ queryKey: ["plugins"] });
			void queryClient.invalidateQueries({ queryKey: ["manifest"] });
			toast.add({ title: t`${item.name} installed on ${siteName}` });
		},
		onError: (error) => {
			toast.add({
				title: t`Failed to install the plugin`,
				description: getMutationError(error) ?? undefined,
				variant: "error",
			});
		},
	});

	const canInstall = !item.error;

	return (
		<li className="@container grid min-w-0 gap-4 p-4">
			<div className="flex min-w-0 flex-col gap-3 @lg:flex-row @lg:items-start @lg:justify-between">
				<StorePluginHeading item={item} installedVersion={item.installedVersion}>
					<StoreAvailabilityBadges item={item} />
					{!item.approved && <Badge variant="warning">{t`New release awaiting approval`}</Badge>}
				</StorePluginHeading>
				<div className="flex shrink-0 flex-wrap items-center gap-2">
					{item.installed ? (
						<>
							<Badge variant="success">{t`Installed`}</Badge>
							<RouterLinkButton to="/plugins-manager" variant="secondary">
								{t`View in Installed`}
							</RouterLinkButton>
						</>
					) : (
						<Button
							variant="primary"
							disabled={!canInstall}
							loading={install.isPending}
							onClick={() => install.mutate()}
						>
							{t`Install`}
						</Button>
					)}
				</div>
			</div>
			<StorePluginDetails item={item} />
		</li>
	);
}

export function SitePluginStorePage({ tabs }: { tabs?: React.ReactNode } = {}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const siteId = manifest?.multiSite?.siteId ?? null;
	const store = useQuery({
		queryKey: ["plugin-store", "site", siteId],
		queryFn: () => fetchSiteStore(siteId!),
		enabled: !!siteId,
	});
	const check = useMutation({
		mutationFn: () => checkStoreReleases(siteId ?? undefined),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["plugin-store"] }),
	});

	const title = tabs ? t`Plugins` : t`Plugin store`;
	if (manifest && !siteId) {
		return (
			<SettingsFrame
				title={title}
				description={t`Choose a site to see the plugins you can install on it.`}
				actions={
					<RouterLinkButton to="/organizations/plugin-store" variant="secondary" icon={<GearSix />}>
						{t`Manage store`}
					</RouterLinkButton>
				}
			>
				{tabs ?? null}
			</SettingsFrame>
		);
	}

	const data = store.data;
	return (
		<SettingsFrame
			title={title}
			description={
				data
					? t`Plugins the deployment admin approved from your plugin repositories. Install one on ${data.site.name}, or remove it; removing keeps its data.`
					: t`Plugins the deployment admin approved from your plugin repositories.`
			}
			actions={
				<div className="flex flex-wrap gap-2">
					<Button
						variant="secondary"
						icon={<ArrowClockwise />}
						loading={check.isPending}
						disabled={!data?.tokenConfigured}
						onClick={() => check.mutate()}
					>
						{t`Check for updates`}
					</Button>
					{data?.canManageStore && (
						<RouterLinkButton
							to="/organizations/plugin-store"
							variant="secondary"
							icon={<GearSix />}
						>
							{t`Manage store`}
						</RouterLinkButton>
					)}
				</div>
			}
		>
			<div className="grid gap-4">
				{tabs}
				{check.error && <Banner variant="error" description={getMutationError(check.error)} />}
				{store.isLoading && (
					<div className="flex justify-center py-12">
						<Loader />
					</div>
				)}
				{store.error && <Banner variant="error" description={getMutationError(store.error)} />}
				{data && (
					<>
						<StoreCheckStatus check={data.lastCheck} />
						{data.items.length === 0 ? (
							<div className="rounded-xl border border-kumo-line bg-kumo-base p-8 text-center">
								<p className="text-base font-medium">{t`No plugins listed yet`}</p>
								<p className="mx-auto mt-1 max-w-md text-sm text-pretty text-kumo-subtle">
									{data.canManageStore
										? t`Add the plugin repositories and the GitHub token, then approve the plugins sites can install.`
										: t`The deployment admin hasn't approved any plugins for the store yet.`}
								</p>
							</div>
						) : (
							<ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
								{data.items.map((item) => (
									<StoreItemCard
										key={item.slug}
										item={item}
										siteId={data.site.id}
										siteName={data.site.name}
									/>
								))}
							</ul>
						)}
					</>
				)}
			</div>
		</SettingsFrame>
	);
}
