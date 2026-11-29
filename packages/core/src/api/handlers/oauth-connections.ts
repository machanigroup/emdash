/**
 * The AI clients and other OAuth applications a person has connected on a
 * multi-site deployment's shared admin host, and revoking them. Each
 * connection is one approval: a refresh token and the access tokens issued
 * from it, bound to the site chosen at consent.
 */

import type { Kysely } from "kysely";

import { hashApiToken } from "../../auth/api-tokens.js";
import { withTransaction } from "../../database/transaction.js";
import type { Database } from "../../database/types.js";
import type { ControlPlaneDatabase } from "../../multisite/types.js";
import { SQL_BATCH_SIZE } from "../../utils/chunks.js";
import type { ApiResult } from "../types.js";
import type { MultiSiteActor } from "./multisite.js";

export interface OAuthConnection {
	id: string;
	clientId: string | null;
	/** The registered client's name, or null when the client registered none. */
	clientName: string | null;
	clientType: string;
	/** The site the connection acts on, or null when it was approved without one. */
	site: { id: string; name: string } | null;
	scopes: string[];
	createdAt: string;
	expiresAt: string;
}

interface ConnectionsContext {
	controlPlane: Kysely<ControlPlaneDatabase>;
	accounts: Kysely<Database>;
}

/** Public id of a connection; the stored refresh-token hash itself stays private. */
function connectionId(refreshTokenHash: string): string {
	return hashApiToken(refreshTokenHash);
}

function liveRefreshTokens(accounts: Kysely<Database>, userId: string) {
	return accounts
		.selectFrom("_emdash_oauth_tokens")
		.where("user_id", "=", userId)
		.where("token_type", "=", "refresh")
		.where("expires_at", ">", new Date().toISOString());
}

export async function handleListOAuthConnections(
	ctx: ConnectionsContext,
	actor: MultiSiteActor,
): Promise<ApiResult<{ items: OAuthConnection[] }>> {
	try {
		const rows = await liveRefreshTokens(ctx.accounts, actor.id)
			.select([
				"token_hash",
				"client_id",
				"client_type",
				"site_id",
				"scopes",
				"created_at",
				"expires_at",
			])
			.orderBy("created_at", "desc")
			.limit(SQL_BATCH_SIZE)
			.execute();
		const clientIds = [...new Set(rows.flatMap((row) => (row.client_id ? [row.client_id] : [])))];
		const siteIds = [...new Set(rows.flatMap((row) => (row.site_id ? [row.site_id] : [])))];
		const [clients, sites] = await Promise.all([
			clientIds.length
				? ctx.accounts
						.selectFrom("_emdash_oauth_clients")
						.select(["id", "name"])
						.where("id", "in", clientIds)
						.execute()
				: [],
			siteIds.length
				? ctx.controlPlane
						.selectFrom("_emdash_sites")
						.select(["id", "name"])
						.where("id", "in", siteIds)
						.execute()
				: [],
		]);
		const clientNames = new Map(clients.map((client) => [client.id, client.name]));
		const siteNames = new Map(sites.map((site) => [site.id, site.name]));
		return {
			success: true,
			data: {
				items: rows.map((row) => {
					const siteName = row.site_id ? siteNames.get(row.site_id) : undefined;
					return {
						id: connectionId(row.token_hash),
						clientId: row.client_id,
						clientName: (row.client_id && clientNames.get(row.client_id)) || null,
						clientType: row.client_type,
						site: row.site_id && siteName ? { id: row.site_id, name: siteName } : null,
						scopes: parseScopes(row.scopes),
						createdAt: row.created_at,
						expiresAt: row.expires_at,
					};
				}),
			},
		};
	} catch (error) {
		console.error("[emdash:multisite] listing connected applications failed:", error);
		return {
			success: false,
			error: { code: "CONNECTION_LIST_ERROR", message: "Failed to list connected applications" },
		};
	}
}

/** Revokes one of the signed-in person's connections, with every token issued from it. */
export async function handleRevokeOAuthConnection(
	ctx: ConnectionsContext,
	actor: MultiSiteActor,
	id: string,
): Promise<ApiResult<{ revoked: true }>> {
	try {
		const rows = await liveRefreshTokens(ctx.accounts, actor.id).select("token_hash").execute();
		const match = rows.find((row) => connectionId(row.token_hash) === id);
		if (!match) {
			return { success: false, error: { code: "NOT_FOUND", message: "Connection not found" } };
		}
		await withTransaction(ctx.accounts, async (trx) => {
			await trx
				.deleteFrom("_emdash_oauth_tokens")
				.where("refresh_token_hash", "=", match.token_hash)
				.execute();
			await trx
				.deleteFrom("_emdash_oauth_tokens")
				.where("token_hash", "=", match.token_hash)
				.execute();
		});
		return { success: true, data: { revoked: true } };
	} catch (error) {
		console.error("[emdash:multisite] revoking a connected application failed:", error);
		return {
			success: false,
			error: { code: "CONNECTION_REVOKE_ERROR", message: "Failed to revoke the connection" },
		};
	}
}

function parseScopes(json: string): string[] {
	const parsed: unknown = JSON.parse(json);
	return Array.isArray(parsed)
		? parsed.filter((scope): scope is string => typeof scope === "string")
		: [];
}
