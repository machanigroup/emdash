import {
	isSafePluginPagePath,
	normalizePluginPagePath,
	type LinkTarget,
	type PageQuery,
} from "@emdash-cms/blocks";

const ADMIN_PATH_PATTERN = /^\/[a-z0-9][a-z0-9/_-]*$/i;

/** Admin screens only Deployment Admins can open. */
const DEPLOYMENT_ADMIN_PATHS = ["/organizations/audit", "/organizations/health"];

export function isDeploymentAdminPath(path: string): boolean {
	return DEPLOYMENT_ADMIN_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function withQuery(url: string, query: PageQuery | undefined): string {
	if (!query) return url;
	const search = new URLSearchParams(query).toString();
	return search ? `${url}?${search}` : url;
}

export interface PluginLinkOptions {
	/** Whether the user can open an admin screen; links to screens they can't open are hidden. */
	canOpenAdminPath?: (path: string) => boolean;
}

export function resolvePluginLinkTarget(
	pluginId: string,
	target: LinkTarget,
	options: PluginLinkOptions = {},
): string | null {
	switch (target.kind) {
		case "content": {
			if (!target.collection || !target.id) return null;
			const url = `/_emdash/admin/content/${encodeURIComponent(target.collection)}/${encodeURIComponent(target.id)}`;
			const search = new URLSearchParams();
			if (target.locale) search.set("locale", target.locale);
			if (target.revision) search.set("revision", target.revision);
			if (target.revision && target.rollback) search.set("rollback", "1");
			const query = search.toString();
			return query ? `${url}?${query}` : url;
		}
		case "plugin-page": {
			const path = normalizePluginPagePath(target.path);
			if (!isSafePluginPagePath(path)) return null;
			return withQuery(
				`/_emdash/admin/plugins/${encodeURIComponent(pluginId)}${path}`,
				target.query,
			);
		}
		case "plugin-settings":
			return `/_emdash/admin/plugins-manager/${encodeURIComponent(pluginId)}/settings`;
		case "admin": {
			if (!ADMIN_PATH_PATTERN.test(target.path) || target.path.includes("//")) return null;
			if (options.canOpenAdminPath && !options.canOpenAdminPath(target.path)) return null;
			return withQuery(`/_emdash/admin${target.path}`, target.query);
		}
		case "external": {
			try {
				const url = new URL(target.url);
				return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:"
					? url.href
					: null;
			} catch {
				return null;
			}
		}
	}
}
