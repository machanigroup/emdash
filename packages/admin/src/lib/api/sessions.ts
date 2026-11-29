/**
 * The signed-in user's sessions
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

export interface UserSession {
	id: string;
	/** passkey, oauth, magic_link, handoff, external, or legacy */
	method: string;
	secondFactor: boolean;
	ip: string | null;
	userAgent: string | null;
	createdAt: string;
	lastSeenAt: string;
	expiresAt: string;
	current: boolean;
}

export async function fetchSessions(): Promise<UserSession[]> {
	const response = await apiFetch(`${API_BASE}/auth/sessions`);
	const data = await parseApiResponse<{ items: UserSession[] }>(
		response,
		i18n._(msg`Failed to load sessions`),
	);
	return data.items;
}

export async function revokeSession(id: string): Promise<void> {
	const response = await apiFetch(`${API_BASE}/auth/sessions/${encodeURIComponent(id)}`, {
		method: "DELETE",
	});
	await parseApiResponse(response, i18n._(msg`Failed to sign out the session`));
}

/** Signs out every session except the current one. */
export async function revokeOtherSessions(): Promise<{ revoked: number }> {
	const response = await apiFetch(`${API_BASE}/auth/sessions`, { method: "DELETE" });
	return parseApiResponse(response, i18n._(msg`Failed to sign out other sessions`));
}
