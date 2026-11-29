import type { Kysely } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
	createUserSession,
	revokeUserSession,
	sessionPolicy,
} from "../../../src/auth/user-sessions.js";
import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

vi.mock("astro:middleware", () => ({
	defineMiddleware: (handler: unknown) => handler,
}));
vi.mock("virtual:emdash/auth", () => ({ authenticate: undefined }), { virtual: true });
vi.mock("virtual:emdash/config", () => ({ default: {} }), { virtual: true });
vi.mock("virtual:emdash/wait-until", () => ({ waitUntil: undefined }), { virtual: true });

let onRequest: typeof import("../../../src/astro/middleware/auth.js").onRequest;

beforeAll(async () => {
	vi.stubEnv("DEV", false);
	({ onRequest } = await import("../../../src/astro/middleware/auth.js"));
});

afterAll(() => {
	vi.unstubAllEnvs();
});

const SECOND_FACTOR = { sessions: { adminSecondFactor: true } };

async function request(
	db: Kysely<Database>,
	path: string,
	stored: { id: string; sid?: string },
	options: { method?: string; config?: Record<string, unknown> } = {},
) {
	const session = { get: vi.fn(async () => stored), set: vi.fn(), destroy: vi.fn() };
	const url = new URL(path, "https://example.com");
	const locals: Record<string, unknown> = { emdash: { db, config: options.config ?? {} } };
	const context = {
		request: new Request(url, {
			method: options.method ?? "GET",
			headers: { "X-EmDash-Request": "1" },
		}),
		url,
		locals,
		session,
		cookies: { get: () => undefined },
		redirect: vi.fn(
			(location: string) => new Response(null, { status: 302, headers: { location } }),
		),
	};
	const response = await onRequest(context as never, async () => new Response("ok"));
	return { response, session, locals };
}

describe("auth middleware session records", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
		const now = new Date().toISOString();
		for (const [id, role] of [
			["admin-1", 50],
			["editor-1", 40],
		] as const) {
			await db
				.insertInto("users")
				.values({
					id,
					email: `${id}@example.com`,
					name: id,
					role,
					email_verified: 1,
					created_at: now,
					updated_at: now,
				})
				.execute();
		}
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	const sessionFor = (userId: string, method: "oauth" | "passkey") =>
		createUserSession(db, { userId, method, policy: sessionPolicy(SECOND_FACTOR) });

	it("signs out a revoked session", async () => {
		const sid = (await sessionFor("editor-1", "passkey"))!;
		await revokeUserSession(db, "editor-1", sid);
		const { response, session } = await request(db, "/_emdash/api/content/posts", {
			id: "editor-1",
			sid,
		});
		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ error: { code: "SESSION_ENDED" } });
		expect(session.destroy).toHaveBeenCalled();
	});

	it("holds an Admin who signed in without a passkey at the second step", async () => {
		const sid = (await sessionFor("admin-1", "oauth"))!;
		const stored = { id: "admin-1", sid };
		const blocked = await request(db, "/_emdash/api/content/posts", stored, {
			config: SECOND_FACTOR,
		});
		expect(blocked.response.status).toBe(403);
		expect(await blocked.response.json()).toMatchObject({
			error: { code: "SECOND_FACTOR_REQUIRED" },
		});

		const me = await request(db, "/_emdash/api/auth/me", stored, { config: SECOND_FACTOR });
		expect(me.response.status).toBe(200);
		expect(me.locals.secondFactorRequired).toBe(true);

		const enroll = await request(db, "/_emdash/api/auth/passkey/register/options", stored, {
			method: "POST",
			config: SECOND_FACTOR,
		});
		expect(enroll.response.status).toBe(200);
	});

	it("refuses a new passkey from a session that skipped the passkey the Admin already has", async () => {
		await db
			.insertInto("credentials")
			.values({
				id: "cred-1",
				user_id: "admin-1",
				public_key: new Uint8Array([1]),
				algorithm: -7,
				counter: 0,
				device_type: "multiDevice",
				backed_up: 1,
				transports: null,
				name: null,
			})
			.execute();
		const sid = (await sessionFor("admin-1", "oauth"))!;
		const { response } = await request(
			db,
			"/_emdash/api/auth/passkey/register/options",
			{ id: "admin-1", sid },
			{ method: "POST", config: SECOND_FACTOR },
		);
		expect(response.status).toBe(403);
	});

	it("applies sessions.secondFactor to everyone, Admins only, or nobody", async () => {
		const oauthEditor = { id: "editor-1", sid: (await sessionFor("editor-1", "oauth"))! };
		const oauthAdmin = { id: "admin-1", sid: (await sessionFor("admin-1", "oauth"))! };
		const passkeyEditor = { id: "editor-1", sid: (await sessionFor("editor-1", "passkey"))! };
		for (const [stored, secondFactor, status] of [
			[oauthEditor, "everyone", 403],
			[oauthAdmin, "everyone", 403],
			[passkeyEditor, "everyone", 200],
			[oauthEditor, "admins", 200],
			[oauthAdmin, "admins", 403],
			[oauthEditor, "off", 200],
			[oauthAdmin, "off", 200],
		] as const) {
			const { response } = await request(db, "/_emdash/api/content/posts", stored, {
				config: { sessions: { secondFactor } },
			});
			expect({ stored, secondFactor, status: response.status }).toEqual({
				stored,
				secondFactor,
				status,
			});
		}
	});

	it("lets anyone without a passkey add their first one while everyone must use one", async () => {
		const stored = { id: "editor-1", sid: (await sessionFor("editor-1", "oauth"))! };
		const config = { sessions: { secondFactor: "everyone" } };
		const me = await request(db, "/_emdash/api/auth/me", stored, { config });
		expect(me.locals.secondFactorRequired).toBe(true);
		const enroll = await request(db, "/_emdash/api/auth/passkey/register/options", stored, {
			method: "POST",
			config,
		});
		expect(enroll.response.status).toBe(200);
	});

	it("reads adminSecondFactor as secondFactor: admins, unless secondFactor is set", async () => {
		const oauthAdmin = { id: "admin-1", sid: (await sessionFor("admin-1", "oauth"))! };
		const oauthEditor = { id: "editor-1", sid: (await sessionFor("editor-1", "oauth"))! };
		for (const [stored, sessions, status] of [
			[oauthAdmin, { adminSecondFactor: true }, 403],
			[oauthEditor, { adminSecondFactor: true }, 200],
			[oauthAdmin, { adminSecondFactor: true, secondFactor: "off" }, 200],
			[oauthEditor, { adminSecondFactor: false, secondFactor: "everyone" }, 403],
		] as const) {
			const { response } = await request(db, "/_emdash/api/content/posts", stored, {
				config: { sessions },
			});
			expect({ stored, sessions, status: response.status }).toEqual({ stored, sessions, status });
		}
	});

	it("lets Admins who used a passkey, non-Admins, and sites without the setting through", async () => {
		const passkey = (await sessionFor("admin-1", "passkey"))!;
		const oauthEditor = (await sessionFor("editor-1", "oauth"))!;
		const oauthAdmin = (await sessionFor("admin-1", "oauth"))!;
		for (const [stored, config] of [
			[{ id: "admin-1", sid: passkey }, SECOND_FACTOR],
			[{ id: "editor-1", sid: oauthEditor }, SECOND_FACTOR],
			[{ id: "admin-1", sid: oauthAdmin }, {}],
		] as const) {
			const { response } = await request(db, "/_emdash/api/content/posts", stored, { config });
			expect(response.status).toBe(200);
		}
	});
});
