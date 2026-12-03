import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { startUserSession } from "../../../src/auth/start-user-session.js";
import {
	checkUserSession,
	createUserSession,
	listUserSessions,
	revokeUserSession,
	revokeUserSessions,
	sessionPolicy,
	verifySessionUser,
} from "../../../src/auth/user-sessions.js";
import type { Database } from "../../../src/database/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

const HOUR = 60 * 60 * 1000;
const policy = sessionPolicy({
	sessions: { maxAgeSeconds: 24 * 3600, idleTimeoutSeconds: 4 * 3600 },
});

describeEachDialect("sign-in sessions", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<Database>;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		db = ctx.db;
		await db
			.insertInto("users")
			.values({ id: "user-1", email: "a@example.com", name: "A", role: 50, email_verified: 1 })
			.execute();
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("accepts a recorded session and remembers whether it used a passkey", async () => {
		const now = Date.parse("2026-01-01T00:00:00.000Z");
		const oauth = await createUserSession(db, { userId: "user-1", method: "oauth", policy, now });
		const passkey = await createUserSession(db, {
			userId: "user-1",
			method: "passkey",
			policy,
			now,
		});
		expect(await checkUserSession(db, oauth!, "user-1", policy, now + HOUR)).toEqual({
			status: "valid",
			id: oauth,
			secondFactor: false,
		});
		expect(await checkUserSession(db, passkey!, "user-1", policy, now + HOUR)).toMatchObject({
			status: "valid",
			secondFactor: true,
		});
	});

	it("ends a session that was revoked, outlived its lifetime, sat idle, or belongs to someone else", async () => {
		const now = Date.parse("2026-01-01T00:00:00.000Z");
		const id = (await createUserSession(db, { userId: "user-1", method: "oauth", policy, now }))!;
		expect(await checkUserSession(db, id, "user-2", policy, now)).toEqual({
			status: "invalid",
			reason: "unknown",
		});
		expect(await checkUserSession(db, id, "user-1", policy, now + 5 * HOUR)).toEqual({
			status: "invalid",
			reason: "idle",
		});
		await db
			.updateTable("_emdash_user_sessions")
			.set({ last_seen_at: new Date(now + 23 * HOUR).toISOString() })
			.where("id", "=", id)
			.execute();
		expect(await checkUserSession(db, id, "user-1", policy, now + 25 * HOUR)).toEqual({
			status: "invalid",
			reason: "expired",
		});
		const other = (await createUserSession(db, {
			userId: "user-1",
			method: "oauth",
			policy,
			now,
		}))!;
		expect(await revokeUserSession(db, "user-1", other, now)).toBe(true);
		expect(await revokeUserSession(db, "user-1", other, now)).toBe(false);
		expect(await checkUserSession(db, other, "user-1", policy, now)).toEqual({
			status: "invalid",
			reason: "revoked",
		});
	});

	it("records a session that predates session records when asked to adopt it", async () => {
		const session = { set: vi.fn() };
		const check = await verifySessionUser(db, session, { id: "user-1" }, { policy, adopt: true });
		expect(check).toMatchObject({ status: "valid", secondFactor: false });
		expect(session.set).toHaveBeenCalledWith("user", { id: "user-1", sid: expect.any(String) });
		expect(await listUserSessions(db, "user-1", policy)).toHaveLength(1);

		const untouched = { set: vi.fn() };
		expect(await verifySessionUser(db, untouched, { id: "user-1" }, { policy })).toEqual({
			status: "valid",
			id: null,
			secondFactor: false,
		});
		expect(untouched.set).not.toHaveBeenCalled();
	});

	it("signs out every other session and replaces the browser's session on a new sign-in", async () => {
		let stored: { id: string; sid?: string } | undefined;
		const session = {
			get: async () => stored,
			regenerate: async () => {},
			set: (_key: "user", value: { id: string; sid?: string }) => {
				stored = value;
			},
		};
		const request = new Request("https://example.com/_emdash/api/auth/passkey/verify", {
			headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130.0" },
		});
		await startUserSession(db, session, "user-1", { method: "oauth", request });
		const first = stored!.sid!;
		await startUserSession(db, session, "user-1", { method: "passkey", request });
		const second = stored!.sid!;
		expect(second).not.toBe(first);
		expect(await checkUserSession(db, first, "user-1", policy)).toMatchObject({
			reason: "revoked",
		});

		const listed = await listUserSessions(db, "user-1", policy);
		expect(listed).toEqual([
			expect.objectContaining({ id: second, method: "passkey", secondFactor: true }),
		]);
		expect(listed[0]!.userAgent).toContain("Chrome");

		const elsewhere = await createUserSession(db, { userId: "user-1", method: "oauth", policy });
		expect(await revokeUserSessions(db, "user-1", { exceptId: second })).toBe(1);
		expect(await checkUserSession(db, elsewhere!, "user-1", policy)).toMatchObject({
			reason: "revoked",
		});
		expect(await checkUserSession(db, second, "user-1", policy)).toMatchObject({ status: "valid" });
	});
});
