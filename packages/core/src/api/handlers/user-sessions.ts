/**
 * Listing and revoking sign-in sessions.
 */

import type { Kysely } from "kysely";

import {
	listUserSessions,
	revokeUserSession,
	revokeUserSessions,
	type SessionPolicy,
	type UserSessionSummary,
} from "../../auth/user-sessions.js";
import { AuditRepository } from "../../database/repositories/audit.js";
import type { Database } from "../../database/types.js";
import type { ApiResult } from "../types.js";

export interface SessionListItem extends UserSessionSummary {
	/** Whether this is the session making the request. */
	current: boolean;
}

export async function handleListSessions(
	db: Kysely<Database>,
	userId: string,
	currentId: string | undefined,
	policy: SessionPolicy,
): Promise<ApiResult<{ items: SessionListItem[] }>> {
	try {
		const sessions = await listUserSessions(db, userId, policy);
		return {
			success: true,
			data: {
				items: sessions.map((session) => ({ ...session, current: session.id === currentId })),
			},
		};
	} catch (error) {
		console.error("[user-sessions] listing sessions failed:", error);
		return {
			success: false,
			error: { code: "SESSION_LIST_ERROR", message: "Failed to list sessions" },
		};
	}
}

/**
 * Revokes sessions of `userId`: the one named by `sessionId`, or all of them
 * except `keepId` when `sessionId` is null. Recorded in the audit log.
 */
export async function handleRevokeSessions(
	db: Kysely<Database>,
	input: {
		userId: string;
		sessionId: string | null;
		keepId?: string | null;
		actorId: string;
		actorIp?: string | null;
	},
): Promise<ApiResult<{ revoked: number }>> {
	try {
		let revoked: number;
		if (input.sessionId) {
			revoked = (await revokeUserSession(db, input.userId, input.sessionId)) ? 1 : 0;
			if (revoked === 0) {
				return { success: false, error: { code: "NOT_FOUND", message: "Session not found" } };
			}
		} else {
			revoked = await revokeUserSessions(db, input.userId, { exceptId: input.keepId });
		}
		await new AuditRepository(db).log({
			actorId: input.actorId,
			actorIp: input.actorIp ?? undefined,
			action: "session_revoke",
			resourceType: "user",
			resourceId: input.userId,
			details: { sessionId: input.sessionId, revoked },
			status: "success",
		});
		return { success: true, data: { revoked } };
	} catch (error) {
		console.error("[user-sessions] revoking sessions failed:", error);
		return {
			success: false,
			error: { code: "SESSION_REVOKE_ERROR", message: "Failed to revoke sessions" },
		};
	}
}
