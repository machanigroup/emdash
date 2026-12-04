import type { RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import { editorialMinRole } from "../api/authorize.js";
import { isMainDatabase, type RequestSite, type SiteRouter } from "../astro/middleware/site.js";
import type { Database, UserTable } from "../database/types.js";
import {
	applyNameSearch,
	findPeopleByName,
	type MentionablePerson,
} from "../editorial/mentions.js";
import type { EmDashRuntime } from "../emdash-runtime.js";
import { EmailNotConfiguredError } from "../plugins/email.js";
import type { EmailMessage } from "../plugins/types.js";
import { refreshSiteAccount } from "./identity.js";
import type { ControlPlaneDatabase } from "./types.js";

/** Runs `fn` with another site's runtime, as the admin host's middleware provides. */
export type SiteRunner = <T>(
	site: RequestSite,
	fn: (runtime: EmDashRuntime) => Promise<T>,
) => Promise<T>;

/** Sends one message through an email pipeline, as `source`. */
export type EmailSender = (message: EmailMessage, source: string) => Promise<void>;

/**
 * What code running as one site of a multi-site deployment needs from the
 * control plane: the site's people, their current access, the shared admin
 * host, and the deployment's fallback email provider.
 */
export interface SiteServices {
	siteId: string;
	/** The shared admin host's origin, or null when people sign in on each site. */
	adminUrl: string | null;
	/**
	 * Members of the site's organization who may take part in editorial
	 * threads on the site, matched by display name. Deployment Admins who aren't
	 * members are left out.
	 */
	searchMembers(query: string): Promise<MentionablePerson[]>;
	/**
	 * Rechecks each user's access to the site with the control plane and brings
	 * the site's copies of their accounts up to date: members get a current copy
	 * with their site role, and copies of people who lost access are disabled.
	 * Returns the role of each user who still has access.
	 */
	refreshAccounts(
		siteDb: Kysely<Database>,
		userIds: Iterable<string>,
	): Promise<Map<string, RoleLevel>>;
	/**
	 * The email pipeline of the site on the deployment's main database, for a
	 * site with no active provider of its own, as invitations use. Null when it
	 * has none either.
	 */
	fallbackEmail(): Promise<EmailSender | null>;
}

type PeopleDatabase = ControlPlaneDatabase & { users: UserTable };

/**
 * The email pipeline of the first active site on the deployment's main
 * database (by name or by the same options), where Settings, Email is usually
 * set up. Null when it has no active provider.
 */
export async function mainSiteEmailSender(
	router: SiteRouter,
	runOnSite: SiteRunner,
): Promise<EmailSender | null> {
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
	return (message, source) =>
		runOnSite(site, async (runtime) => {
			if (!runtime.email) throw new EmailNotConfiguredError();
			await runtime.email.send(message, source);
		});
}

export function createSiteServices(
	router: SiteRouter,
	siteId: string,
	runOnSite: SiteRunner,
	adminUrl: string | null,
): SiteServices {
	let fallback: Promise<EmailSender | null> | undefined;
	return {
		siteId,
		adminUrl,
		searchMembers(query) {
			// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the control plane holds both the organization tables and the accounts
			const plane = router.controlPlane as unknown as Kysely<PeopleDatabase>;
			return findPeopleByName(
				(search) =>
					applyNameSearch(
						plane
							.selectFrom("_emdash_org_members as m")
							.innerJoin("_emdash_sites as s", "s.org_id", "m.org_id")
							.innerJoin("users as u", "u.id", "m.user_id")
							.leftJoin("_emdash_site_role_overrides as o", (join) =>
								join.onRef("o.site_id", "=", "s.id").onRef("o.user_id", "=", "m.user_id"),
							)
							.select(["u.id as id", "u.name as name", "u.avatar_url as avatar_url"])
							.where("s.id", "=", siteId)
							.where("s.status", "=", "active")
							.where("u.disabled", "=", 0)
							.where((eb) => eb(eb.fn.coalesce("o.role", "m.role"), ">=", editorialMinRole())),
						"u.name",
						"u.id",
						search,
					).execute(),
				query,
			);
		},
		async refreshAccounts(siteDb, userIds) {
			const roles = new Map<string, RoleLevel>();
			for (const userId of new Set(userIds)) {
				try {
					// oxlint-disable-next-line no-await-in-loop -- each account is checked and copied on its own
					const role = await refreshSiteAccount(
						router.controlPlane,
						router.controlAccounts,
						siteDb,
						siteId,
						userId,
					);
					if (role !== null) roles.set(userId, role);
				} catch (error) {
					console.error("[emdash:multisite] rechecking a person's site access failed:", error);
				}
			}
			return roles;
		},
		fallbackEmail() {
			fallback ??= mainSiteEmailSender(router, runOnSite).catch((error: unknown) => {
				console.error("[emdash:multisite] finding the main site's email provider failed:", error);
				return null;
			});
			return fallback;
		},
	};
}
