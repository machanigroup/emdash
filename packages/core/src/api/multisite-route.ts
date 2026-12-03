import { createInviteToken, InviteError, Role, type RoleLevel } from "@emdash-cms/auth";
import { createKyselyAdapter } from "@emdash-cms/auth/adapters/kysely";

import { after } from "../after.js";
import type { EmDashConfig } from "../astro/integration/runtime.js";
import { isMainDatabase, type RequestSite, type SiteRouter } from "../astro/middleware/site.js";
import type { EmDashHandlers } from "../astro/types.js";
import { getClientIp } from "../auth/rate-limit.js";
import { getTrustedProxyHeaders } from "../auth/trusted-proxy.js";
import { OptionsRepository } from "../database/repositories/options.js";
import type { EmDashRuntime } from "../emdash-runtime.js";
import { oauthSiteRole } from "../multisite/oauth.js";
import { EmailNotConfiguredError } from "../plugins/email.js";
import { resolveEmailLocale } from "./email-locale.js";
import { apiError } from "./error.js";
import type {
	InviteEmailSender,
	InviteMail,
	MultiSiteActor,
	MultiSiteHandlerContext,
} from "./handlers/multisite.js";
import type { SiteRoleResolver } from "./handlers/oauth-authorization.js";
import { siteMediaUrlResolver } from "./handlers/shared-media.js";
import { inviteEmailBrand, inviteEmailProvider } from "./invite-email.js";
import { getSiteBaseUrl } from "./site-url.js";

/**
 * Invites an email to create an account on the admin host, so someone added
 * to an organization before they have an account can sign in and join it.
 * The account gets no deployment-wide role; its access comes from the
 * organization invitation. Returns the invitation link, or null when an
 * account already uses the email.
 */
function accountInviter(
	emdash: Pick<EmDashHandlers, "db" | "config">,
	request: Request,
): (email: string, invitedBy: string) => Promise<string | null> {
	return async (email, invitedBy) => {
		try {
			const result = await createInviteToken(
				{ baseUrl: await getSiteBaseUrl(emdash.db, request, emdash.config) },
				createKyselyAdapter(emdash.db),
				email,
				Role.SUBSCRIBER,
				invitedBy,
			);
			return result.url;
		} catch (error) {
			if (error instanceof InviteError && error.code === "user_exists") return null;
			throw error;
		}
	};
}

/** Runs `fn` with another site's runtime, as the admin host's middleware provides. */
type SiteRunner = <T>(site: RequestSite, fn: (runtime: EmDashRuntime) => Promise<T>) => Promise<T>;

/**
 * The email pipeline invitation emails go through: the admin host's own when
 * it has an active provider, otherwise that of the first site on the
 * deployment's main database (by name or by the same options), where Settings → Email is usually set up. Null when neither
 * has an active provider. Invitations are sent as system emails, which plugin
 * hooks never see.
 */
async function inviteEmailSender(
	emdash: Pick<EmDashHandlers, "email">,
	router: SiteRouter,
	runOnSite: SiteRunner | undefined,
): Promise<InviteEmailSender | null> {
	const own = emdash.email;
	if (own?.isAvailable()) return (message) => own.send(message, "system");
	if (!runOnSite) return null;
	const active = await router.controlPlane
		.selectFrom("_emdash_sites")
		.select(["id", "database_ref"])
		.where("status", "=", "active")
		.orderBy("created_at")
		.execute();
	const main = active.find((row) => isMainDatabase(router.deployment, row.database_ref));
	const site = main ? await router.siteById(main.id) : null;
	if (!site) return null;
	const available = await runOnSite(site, async (runtime) => runtime.email?.isAvailable() ?? false);
	if (!available) return null;
	return (message) =>
		runOnSite(site, async (runtime) => {
			if (!runtime.email) throw new EmailNotConfiguredError();
			await runtime.email.send(message, "system");
		});
}

/** Writes invitation emails in the admin's branding. */
function inviteMail(
	emdash: Pick<EmDashHandlers, "db" | "email" | "config">,
	config: EmDashConfig,
	request: Request | undefined,
	router: SiteRouter,
	runOnSite: SiteRunner | undefined,
	createStorage: SiteStorageFactory | undefined,
): InviteMail {
	const origin = config.multiSite?.adminUrl ?? (request ? new URL(request.url).origin : "");
	let sender: Promise<InviteEmailSender | null> | undefined;
	return {
		sender: () => (sender ??= inviteEmailSender(emdash, router, runOnSite)),
		brand: inviteEmailBrand(config, origin, "EmDash"),
		provider: inviteEmailProvider(config),
		locale: async () => {
			const siteLocale = await new OptionsRepository(emdash.db).get("emdash:locale");
			return request ? resolveEmailLocale(siteLocale, request) : "en";
		},
		...(createStorage
			? {
					mediaUrls: async (siteId: string) => {
						const site = await router.siteById(siteId);
						return site ? siteMediaUrlResolver(site.config, createStorage) : null;
					},
				}
			: {}),
	};
}

/** Creates a site's media storage, for the logos invitation emails show. */
export type SiteStorageFactory = Parameters<typeof siteMediaUrlResolver>[1];

/**
 * The handler context and signed-in user for a multi-site management route,
 * or the error response to return. These routes only exist on the shared
 * admin host, where the middleware provides the control plane.
 */
export function multiSiteRequest(
	locals: {
		emdashMultiSite?: { router: SiteRouter; config: EmDashConfig; runOnSite?: SiteRunner };
		emdash?: Pick<EmDashHandlers, "db" | "email" | "config">;
		user?: { id: string; role: RoleLevel };
	},
	request?: Request,
	options: { createStorage?: SiteStorageFactory } = {},
): { ctx: MultiSiteHandlerContext; actor: MultiSiteActor } | Response {
	const multiSite = locals.emdashMultiSite;
	if (!multiSite?.config.multiSite) {
		return apiError("NOT_FOUND", "Multi-site management is only available on the admin host", 404);
	}
	const { user, emdash } = locals;
	if (!user) return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	const { router } = multiSite;
	return {
		ctx: {
			controlPlane: router.controlPlane,
			accounts: router.controlAccounts,
			config: multiSite.config.multiSite,
			deployment: router.deployment,
			siteDatabase: async (siteId: string) => {
				const db = await router.siteDatabase(siteId);
				if (db) after(() => db.destroy());
				return db;
			},
			invalidateHosts: () => router.invalidate(),
			actorIp: request ? getClientIp(request, getTrustedProxyHeaders(multiSite.config)) : null,
			...(emdash && request ? { inviteAccount: accountInviter(emdash, request) } : {}),
			...(emdash
				? {
						mail: inviteMail(
							emdash,
							multiSite.config,
							request,
							router,
							multiSite.runOnSite,
							options.createStorage,
						),
					}
				: {}),
		},
		actor: { id: user.id, role: user.role },
	};
}

/**
 * On the shared admin host, resolves the role a person holds on the site an
 * OAuth token is bound to. Undefined everywhere else, where tokens aren't
 * bound to a site.
 */
export function oauthSiteRoles(locals: {
	emdashMultiSite?: { router: SiteRouter };
}): SiteRoleResolver | undefined {
	const router = locals.emdashMultiSite?.router;
	if (!router) return undefined;
	return (userId, siteId) =>
		oauthSiteRole(router.controlPlane, router.controlAccounts, userId, siteId);
}
