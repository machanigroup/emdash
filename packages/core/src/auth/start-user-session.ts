import type { Kysely } from "kysely";

import type { EmDashConfig } from "../astro/integration/runtime.js";
import type { Database } from "../database/types.js";
import {
	createUserSession,
	requestDetails,
	revokeUserSession,
	sessionPolicy,
	type SessionMethod,
} from "./user-sessions.js";

export interface StartUserSessionOptions {
	/** How the user signed in. Defaults to `legacy`, which isn't a second factor. */
	method?: SessionMethod;
	/** The sign-in request, for the session's "signed in from" details. */
	request?: Request;
	config?: EmDashConfig | null;
}

/**
 * Signs `userId` in on `session` and records the session. A session the
 * browser already had is revoked, so signing in again replaces it.
 */
export async function startUserSession(
	db: Kysely<Database>,
	session: {
		set(key: "user", value: { id: string; sid?: string }): void;
		get?(key: "user"): Promise<{ id: string; sid?: string } | undefined>;
	},
	userId: string,
	options: StartUserSessionOptions = {},
): Promise<void> {
	await db
		.updateTable("users")
		.set({ last_login_at: new Date().toISOString() })
		.where("id", "=", userId)
		.execute();
	const previous = await Promise.resolve(session.get?.("user")).catch(() => undefined);
	if (previous?.sid) await revokeUserSession(db, previous.id, previous.sid).catch(() => false);
	const sid = await createUserSession(db, {
		userId,
		method: options.method ?? "legacy",
		details: requestDetails(options.request, options.config),
		policy: sessionPolicy(options.config),
	});
	session.set("user", sid ? { id: userId, sid } : { id: userId });
}
