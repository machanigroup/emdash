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
 * Signs `userId` in on `session`, under a new session id, and records the
 * session. A session the browser already had is revoked, so signing in again
 * replaces it.
 *
 * `session.set()` alone keeps the id named by the request's session cookie
 * whenever that id is live in the store, so whoever already holds that id
 * would share the signed-in session. `regenerate()` issues a new id and
 * removes the old one from the store.
 */
export async function startUserSession(
	db: Kysely<Database>,
	session: {
		regenerate(): Promise<void>;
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
	await session.regenerate();
	session.set("user", sid ? { id: userId, sid } : { id: userId });
}
