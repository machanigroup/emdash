/**
 * The signed-in person's in-app notifications on the current site
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

/** `mention` and `reply` come from editorial comments; other features add kinds. */
export type NotificationKind = "mention" | "reply" | (string & {});

export interface NotificationItem {
	id: string;
	kind: NotificationKind;
	actor: { id: string; name: string | null; avatarUrl: string | null } | null;
	collection: string | null;
	entryId: string | null;
	threadId: string | null;
	commentId: string | null;
	/** The entry's title when the notification was written. */
	subject: string;
	excerpt: string | null;
	data: Record<string, unknown> | null;
	createdAt: string;
	readAt: string | null;
}

export interface NotificationPage {
	items: NotificationItem[];
	nextCursor?: string;
	unreadCount: number;
}

export const notificationsQueryKey = ["notifications"] as const;
export const unreadNotificationsQueryKey = ["notifications", "unread"] as const;

export async function fetchNotifications(
	options: { status?: "unread" | "all"; cursor?: string; limit?: number } = {},
): Promise<NotificationPage> {
	const params = new URLSearchParams({
		status: options.status ?? "all",
		limit: String(options.limit ?? 20),
	});
	if (options.cursor) params.set("cursor", options.cursor);
	const response = await apiFetch(`${API_BASE}/notifications?${params}`);
	return parseApiResponse<NotificationPage>(response, i18n._(msg`Failed to load notifications`));
}

export async function fetchUnreadNotificationCount(): Promise<number> {
	const response = await apiFetch(`${API_BASE}/notifications/unread`);
	const data = await parseApiResponse<{ count: number }>(
		response,
		i18n._(msg`Failed to load notifications`),
	);
	return data.count ?? 0;
}

export async function markNotificationsRead(
	input: { ids: string[] } | { threadId: string } | { all: true },
): Promise<{ updated: number; unreadCount: number }> {
	const response = await apiFetch(`${API_BASE}/notifications/read`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	return parseApiResponse(response, i18n._(msg`Failed to mark notifications as read`));
}
