/**
 * The plain role catalogue and the invitations API of a multi-site admin host,
 * used by the Users page to invite people and to set their access in one call.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

const BASE = `${API_BASE}/multisite`;

export type PlainRoleKey =
	| "viewer"
	| "contributor"
	| "author"
	| "editor"
	| "site_admin"
	| "company_admin"
	| "group_admin";

export type InvitationRoleKey = Exclude<PlainRoleKey, "group_admin">;
export type InvitationSiteRole = InvitationRoleKey | "no_access";

export interface PlainRole {
	key: PlainRoleKey;
	name: string;
	description: string;
	emdashRole: number;
	emdashRoleName: string;
	scopes: Array<"site" | "company" | "group">;
	grantable: boolean;
}

export async function fetchRoleCatalogue(): Promise<PlainRole[]> {
	const response = await apiFetch(`${BASE}/roles`);
	const data = await parseApiResponse<{ items: PlainRole[] }>(
		response,
		i18n._(msg`Failed to load roles`),
	);
	return data.items;
}

export interface InvitationInput {
	orgId: string;
	role: InvitationRoleKey;
	sites?: Array<{ siteId: string; role: InvitationSiteRole | null }>;
	teamIds?: string[];
	notify?: "on_change" | "always" | "never";
}

export interface Invitation {
	email: string;
	orgId: string;
	state: "pending" | "member" | "expired";
	userId: string | null;
	role: InvitationRoleKey;
	emdashRole: number;
	sites: Array<{ siteId: string; role: InvitationSiteRole }>;
	teamIds: string[];
	expiresAt: string | null;
	emailDelivery?: "sent" | "daily_limit" | "rate_limited" | "failed" | "not_sent";
	inviteUrl?: string;
	etag: string;
}

/** Creates or updates one person's access to one company. */
export async function putInvitation(email: string, input: InvitationInput): Promise<Invitation> {
	const response = await apiFetch(`${BASE}/invitations/${encodeURIComponent(email)}`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	return parseApiResponse(response, i18n._(msg`Failed to send the invitation`));
}
