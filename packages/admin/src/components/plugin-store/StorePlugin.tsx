/**
 * Shared pieces of the plugin store screens: a plugin's name, versions and
 * status, its capabilities and its release notes.
 */

import { Badge, Collapsible } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { CaretDown } from "@phosphor-icons/react";
import * as React from "react";

import type { CatalogCheck, StoreItem } from "../../lib/api/plugin-store.js";
import { renderMarkdown } from "../../lib/markdown.js";
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { ADMIN_NAV_ICONS } from "../admin-navigation-icons.js";

export function StoreWhen({ at }: { at: string }) {
	const { i18n } = useLingui();
	return (
		<time
			dateTime={at}
			title={formatDate(at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })}
		>
			<bdi>{formatRelativeTime(at, i18n.locale)}</bdi>
		</time>
	);
}

/** When the store last read GitHub, and any repository it couldn't read. */
export function StoreCheckStatus({ check }: { check: CatalogCheck | null }) {
	const { t } = useLingui();
	if (!check) return <p className="text-sm leading-5 text-kumo-subtle">{t`Not checked yet`}</p>;
	return (
		<div className="grid gap-2">
			<p className="text-sm leading-5 text-kumo-subtle">
				{t`Last checked`} <StoreWhen at={check.at} />
			</p>
			{check.errors.map((error) => (
				<p key={`${error.repo}:${error.code}`} className="text-sm leading-5 text-kumo-danger">
					<bdi className="font-medium">{error.repo}</bdi>: {error.message}
				</p>
			))}
		</div>
	);
}

/** The plugin's icon, name, repository and versions, with its availability badges. */
export function StorePluginHeading({
	item,
	installedVersion,
	children,
}: {
	item: StoreItem;
	installedVersion?: string | null;
	children?: React.ReactNode;
}) {
	const { t } = useLingui();
	return (
		<div className="flex min-w-0 items-start gap-3">
			<div className="shrink-0 rounded-md bg-kumo-tint p-2 text-kumo-subtle" aria-hidden="true">
				<ADMIN_NAV_ICONS.plugins className="size-5" />
			</div>
			<div className="grid min-w-0 flex-1 gap-1">
				<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
					<h3 className="min-w-0 break-words text-base font-semibold leading-6">{item.name}</h3>
					{item.latestVersion && (
						<span className="text-sm leading-5 text-kumo-subtle tabular-nums">
							<bdi>v{item.latestVersion}</bdi>
						</span>
					)}
					{children}
				</div>
				<p className="flex min-w-0 flex-wrap gap-x-1.5 text-xs leading-5 text-kumo-subtle">
					<bdi className="min-w-0 break-all">{item.repo}</bdi>
					{installedVersion && installedVersion !== item.latestVersion && (
						<span className="whitespace-nowrap">{t`Running v${installedVersion}`}</span>
					)}
				</p>
			</div>
		</div>
	);
}

/** Badges for a plugin's place in the CMS build. */
export function StoreAvailabilityBadges({ item }: { item: StoreItem }) {
	const { t } = useLingui();
	return (
		<>
			{item.updateNeedsCmsRelease && <Badge variant="info">{t`Update available`}</Badge>}
			{item.error && <Badge variant="error">{t`Release unreadable`}</Badge>}
		</>
	);
}

/** Description, capabilities, release notes and what an update or install needs. */
export function StorePluginDetails({ item }: { item: StoreItem }) {
	const { t } = useLingui();
	return (
		<div className="grid min-w-0 gap-3">
			{item.description && (
				<p className="text-sm leading-5 text-pretty text-kumo-default">{item.description}</p>
			)}
			{item.error && <p className="text-sm leading-5 text-kumo-danger">{item.error}</p>}
			{item.capabilities.length > 0 && (
				<div className="grid gap-1.5">
					<p className="text-xs font-medium leading-4 text-kumo-subtle">{t`Permissions`}</p>
					<ul className="flex flex-wrap gap-1.5">
						{item.capabilities.map((capability) => (
							<li key={capability}>
								<Badge variant="neutral">
									<bdi className="font-mono text-xs">{capability}</bdi>
								</Badge>
							</li>
						))}
					</ul>
				</div>
			)}
			{item.routes.length > 0 && (
				<div className="grid gap-1.5">
					<p className="text-xs font-medium leading-4 text-kumo-subtle">{t`Routes`}</p>
					<ul className="flex flex-wrap gap-1.5">
						{item.routes.map((route) => (
							<li key={route.name}>
								<Badge variant={route.public ? "warning" : "neutral"}>
									<bdi className="font-mono text-xs">{route.name}</bdi>
									{route.public && <span className="ms-1">{t`Public`}</span>}
								</Badge>
							</li>
						))}
					</ul>
				</div>
			)}
			{item.blocks.length > 0 && (
				<div className="grid gap-1.5">
					<p className="text-xs font-medium leading-4 text-kumo-subtle">{t`Editor blocks`}</p>
					<ul className="grid gap-1">
						{item.blocks.map((block) => (
							<li
								key={block.type}
								className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm leading-5"
							>
								<span className="text-kumo-default">{block.label}</span>
								<bdi className="min-w-0 break-all font-mono text-xs text-kumo-subtle">
									{block.type}
								</bdi>
							</li>
						))}
					</ul>
				</div>
			)}
			{item.updateNeedsCmsRelease && (
				<p className="text-sm leading-5 text-pretty text-kumo-subtle">
					{t`Version ${item.latestVersion} is out. This plugin is built into the CMS, so the update arrives with the next CMS release.`}
				</p>
			)}
			{item.availability === "not-in-build" && (
				<p className="text-sm leading-5 text-pretty text-kumo-subtle">
					{t`Installs from its release without a CMS release, and runs in the sandbox only on the sites that install it.`}
				</p>
			)}
			{item.releaseNotes && (
				<Collapsible.Root>
					<Collapsible.Trigger className="group flex items-center gap-1 text-sm font-medium text-kumo-link">
						{t`Release notes`}
						<CaretDown
							className="size-3.5 transition-transform group-data-[panel-open]:rotate-180"
							aria-hidden="true"
						/>
					</Collapsible.Trigger>
					<Collapsible.Panel className="[&[hidden]:not([hidden='until-found'])]:hidden">
						<div
							className="prose prose-sm mt-2 max-h-80 max-w-none overflow-auto rounded-lg bg-kumo-tint p-3 break-words"
							dangerouslySetInnerHTML={{ __html: renderMarkdown(item.releaseNotes) }}
						/>
						{item.releaseUrl && (
							<a
								className="mt-2 inline-block text-sm text-kumo-link"
								href={item.releaseUrl}
								target="_blank"
								rel="noreferrer noopener"
							>
								{t`View the release on GitHub`}
							</a>
						)}
					</Collapsible.Panel>
				</Collapsible.Root>
			)}
		</div>
	);
}
