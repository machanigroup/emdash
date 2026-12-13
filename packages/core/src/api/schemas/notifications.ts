import { z } from "zod";

import { cursorPaginationQuery } from "./common.js";

export const notificationListQuery = cursorPaginationQuery.extend({
	status: z.enum(["unread", "all"]).optional().default("all").meta({
		description: "`unread` lists only notifications not yet marked read",
	}),
});

export const multisiteNotificationsQuery = z.object({
	limit: z.coerce.number().int().min(1).max(50).optional().default(20),
	status: z.enum(["unread", "all"]).optional().default("all").meta({
		description: "`unread` lists only notifications not yet marked read",
	}),
});

export const notificationsReadBody = z
	.union([
		z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(100) }),
		z.object({ threadId: z.string().min(1).max(64) }),
		z.object({ all: z.literal(true) }),
	])
	.meta({
		id: "NotificationsReadBody",
		description:
			"Which of the caller's notifications to mark read: some by ID, every one about a thread, or all of them",
	});

const notificationActorSchema = z
	.object({ id: z.string(), name: z.string().nullable(), avatarUrl: z.string().nullable() })
	.meta({ id: "NotificationActor" });

export const notificationSchema = z
	.object({
		id: z.string(),
		kind: z.string().meta({
			description:
				"`mention` or `reply` for editorial comments. Other features add kinds, so clients show unknown kinds generically.",
		}),
		actor: notificationActorSchema.nullable().meta({
			description: "Who caused it; `null` for the system or a deleted account",
		}),
		collection: z.string().nullable(),
		entryId: z.string().nullable(),
		threadId: z.string().nullable(),
		commentId: z.string().nullable(),
		subject: z
			.string()
			.meta({ description: "The entry's title when the notification was written" }),
		excerpt: z.string().nullable(),
		data: z.record(z.string(), z.unknown()).nullable(),
		createdAt: z.string(),
		readAt: z.string().nullable(),
	})
	.meta({ id: "Notification" });

export const notificationListResponseSchema = z
	.object({
		items: z.array(notificationSchema),
		nextCursor: z.string().optional(),
		unreadCount: z.number().int(),
	})
	.meta({ id: "NotificationListResponse" });

export const notificationUnreadCountResponseSchema = z
	.object({ count: z.number().int() })
	.meta({ id: "NotificationUnreadCountResponse" });

export const notificationsReadResponseSchema = z
	.object({ updated: z.number().int(), unreadCount: z.number().int() })
	.meta({ id: "NotificationsReadResponse" });

export type NotificationsReadBody = z.infer<typeof notificationsReadBody>;
