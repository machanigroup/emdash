import { isSafePluginPagePath, normalizePluginPagePath } from "@emdash-cms/blocks";
import { useLingui as useLinguiContext } from "@lingui/react";
import { Link } from "@tanstack/react-router";
import type * as React from "react";

import { resolvePluginPagePath } from "../lib/plugin-context";
import { normalizeGroup } from "../lib/sidebar-groups.js";
import { cn } from "../lib/utils";
import { resolveNavIcon } from "./admin-navigation-icons.js";
import { declaredLabelTranslator, NavIcon, resolvePluginPageLabel } from "./Sidebar.js";

export interface PluginSectionConfig {
	adminMode?: "react" | "blocks" | "none";
	adminPages?: Array<{ path: string; label?: string; icon?: string; group?: string }>;
}

export interface PluginSectionPage {
	path: string;
	label?: string;
	icon?: string;
}

/**
 * The pages of the section `page` belongs to: the plugin's pages that share its `group`, in
 * declared order, or none when the page has no group or is the only page in it.
 */
export function pluginSectionPages(
	page: string,
	plugin: PluginSectionConfig | undefined,
	pluginPages: Record<string, React.ComponentType> | undefined,
): { group: string; pages: PluginSectionPage[] } | null {
	const declared = (plugin?.adminPages ?? []).filter(
		(candidate) =>
			isSafePluginPagePath(normalizePluginPagePath(candidate.path)) &&
			(plugin?.adminMode === "blocks" || resolvePluginPagePath(pluginPages, candidate.path)),
	);
	const current = declared.find(
		(candidate) => normalizePluginPagePath(candidate.path) === normalizePluginPagePath(page),
	);
	const group = normalizeGroup(current?.group);
	if (!group) return null;
	const pages = declared
		.filter((candidate) => normalizeGroup(candidate.group) === group)
		.map((candidate) => ({
			path: normalizePluginPagePath(candidate.path),
			label: candidate.label,
			icon: candidate.icon,
		}));
	return pages.length > 1 ? { group, pages } : null;
}

/** Links between the pages of a plugin's section, above the page. */
export function PluginSectionNav({
	pluginId,
	page,
	plugin,
	pluginPages,
}: {
	pluginId: string;
	page: string;
	plugin: PluginSectionConfig | undefined;
	pluginPages: Record<string, React.ComponentType> | undefined;
}) {
	const { i18n, _: translate } = useLinguiContext();
	const section = pluginSectionPages(page, plugin, pluginPages);
	if (!section) return null;
	const translateLabel = declaredLabelTranslator(i18n, (id) => translate(id));
	const current = normalizePluginPagePath(page);

	return (
		<nav aria-label={translateLabel(section.group)} className="mb-6 border-b border-kumo-line">
			<ul className="-mb-px flex flex-wrap gap-x-1">
				{section.pages.map((sectionPage) => {
					const active = sectionPage.path === current;
					return (
						<li key={sectionPage.path} className="min-w-0">
							<Link
								to="/plugins/$pluginId/$"
								params={{ pluginId, _splat: sectionPage.path.slice(1) }}
								aria-current={active ? "page" : undefined}
								className={cn(
									"flex min-w-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium",
									active
										? "border-kumo-brand text-kumo-default"
										: "border-transparent text-kumo-subtle hover:text-kumo-default",
								)}
							>
								<NavIcon
									icon={resolveNavIcon(sectionPage.icon)}
									className="size-4 shrink-0"
									isActive={active}
								/>
								<span className="truncate">
									{resolvePluginPageLabel(sectionPage.label, pluginId, translateLabel)}
								</span>
							</Link>
						</li>
					);
				})}
			</ul>
		</nav>
	);
}
