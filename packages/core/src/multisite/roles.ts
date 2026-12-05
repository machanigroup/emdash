import type { RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import { resolveSiteAccess } from "./custom-roles.js";
import type { ControlPlaneDatabase } from "./types.js";

/**
 * The role a user holds on one site: the site's override when one exists,
 * otherwise the user's role in the site's organization, unless a custom role
 * applies, which gives the highest built-in level it needs. A user who is not
 * a member of the organization has no role, even with an override, so
 * removing a member revokes every site at once. Disabled and unknown sites
 * grant nothing.
 */
export async function resolveEffectiveRole(
	db: Kysely<ControlPlaneDatabase>,
	siteId: string,
	userId: string,
): Promise<RoleLevel | null> {
	return (await resolveSiteAccess(db, siteId, userId))?.role ?? null;
}
