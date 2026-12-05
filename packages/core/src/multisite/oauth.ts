import type { RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import { hashApiToken, OAUTH_TOKEN_ID_PREFIX } from "../auth/api-tokens.js";
import type { Database } from "../database/types.js";
import { findControlPlaneUser, siteRoleFor } from "./identity.js";
import type { ControlPlaneDatabase } from "./types.js";

/** An OAuth access token issued on the shared admin host. */
export interface ControlPlaneGrant {
	userId: string;
	scopes: string[];
	tokenId: string;
	/** The site the token was approved for, or null for a token approved before sites were chosen. */
	siteId: string | null;
}

/**
 * The role a control-plane account holds on an active site, or null when the
 * account is disabled, unknown, or can't reach the site.
 */
export async function oauthSiteRole(
	controlPlane: Kysely<ControlPlaneDatabase>,
	accounts: Kysely<Database>,
	userId: string,
	siteId: string,
): Promise<RoleLevel | null> {
	const [user, site] = await Promise.all([
		findControlPlaneUser(accounts, userId),
		controlPlane
			.selectFrom("_emdash_sites")
			.select("status")
			.where("id", "=", siteId)
			.executeTakeFirst(),
	]);
	if (!user || site?.status !== "active") return null;
	return siteRoleFor(controlPlane, user, siteId);
}

/** Looks up an unexpired OAuth access token in the control plane. */
export async function resolveControlPlaneGrant(
	accounts: Kysely<Database>,
	rawToken: string,
): Promise<ControlPlaneGrant | null> {
	const hash = hashApiToken(rawToken);
	const row = await accounts
		.selectFrom("_emdash_oauth_tokens")
		.select(["user_id", "scopes", "expires_at", "refresh_token_hash", "site_id"])
		.where("token_hash", "=", hash)
		.where("token_type", "=", "access")
		.executeTakeFirst();
	if (!row || new Date(row.expires_at) < new Date()) return null;
	return {
		userId: row.user_id,
		scopes: parseScopes(row.scopes),
		tokenId: `${OAUTH_TOKEN_ID_PREFIX}${hashApiToken(row.refresh_token_hash ?? hash)}`,
		siteId: row.site_id ?? null,
	};
}

function parseScopes(json: string): string[] {
	const parsed: unknown = JSON.parse(json);
	return Array.isArray(parsed)
		? parsed.filter((scope): scope is string => typeof scope === "string")
		: [];
}
