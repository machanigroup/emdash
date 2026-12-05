/**
 * The handler dependencies for a plugin store route on the shared admin host.
 */

import type { EmDashHandlers } from "../astro/types.js";
import type { MultiSiteActor } from "./handlers/multisite.js";
import type { PluginStoreDeps } from "./handlers/plugin-store.js";
import { multiSiteRequest, type MultiSiteRouteScope } from "./multisite-route.js";

type Locals = Parameters<typeof multiSiteRequest>[0] & {
	emdash?: Pick<EmDashHandlers, "configuredPlugins" | "sandboxedPluginEntries">;
};

export function pluginStoreRequest(
	locals: Locals,
	scope: MultiSiteRouteScope,
	request: Request,
): { deps: PluginStoreDeps; actor: MultiSiteActor } | Response {
	const multiSite = multiSiteRequest(locals, scope, request);
	if (multiSite instanceof Response) return multiSite;
	const { emdash, emdashMultiSite } = locals;
	const builtIn = [
		...(emdash?.configuredPlugins ?? []).map((plugin) => ({
			id: plugin.id,
			version: plugin.version,
		})),
		...(emdash?.sandboxedPluginEntries ?? []).map((entry) => ({
			id: entry.id,
			version: entry.version,
		})),
	];
	const runOnSite = emdashMultiSite?.runOnSite;
	return {
		actor: multiSite.actor,
		deps: {
			ctx: multiSite.ctx,
			builtIn,
			withSite: async (siteId, fn) => {
				const site = await emdashMultiSite?.router.siteById(siteId);
				if (!site || !runOnSite) return null;
				return runOnSite(site, (runtime) => fn(runtime));
			},
		},
	};
}
