import type { Block, LinkTargetResolver } from "@emdash-cms/blocks";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchOrganizations } from "./api/multisite.js";
import { isDeploymentAdminPath, resolvePluginLinkTarget } from "./plugin-links.js";

/** Whether any link in `value` opens a screen only Deployment Admins can open. */
function linksToDeploymentScreens(value: unknown): boolean {
	if (Array.isArray(value)) return value.some(linksToDeploymentScreens);
	if (typeof value !== "object" || value === null) return false;
	if (
		"kind" in value &&
		value.kind === "admin" &&
		"path" in value &&
		typeof value.path === "string"
	) {
		return isDeploymentAdminPath(value.path);
	}
	return Object.values(value).some(linksToDeploymentScreens);
}

/**
 * Resolves the links in a plugin's blocks, hiding links to Deployment Admin screens from
 * everyone else. Asks whether the user is a Deployment Admin only when such a link is shown.
 */
export function usePluginLinkResolver(pluginId: string, blocks: Block[]): LinkTargetResolver {
	const needsMonitor = React.useMemo(() => linksToDeploymentScreens(blocks), [blocks]);
	const { data } = useQuery({
		queryKey: ["multisite", "orgs"],
		queryFn: fetchOrganizations,
		enabled: needsMonitor,
		retry: false,
	});
	const canMonitor = data?.canMonitor === true;
	return React.useCallback(
		(target) =>
			resolvePluginLinkTarget(pluginId, target, {
				canOpenAdminPath: (path) => !isDeploymentAdminPath(path) || canMonitor,
			}),
		[pluginId, canMonitor],
	);
}
