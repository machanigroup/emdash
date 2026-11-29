import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createUserSession, sessionPolicy } from "../../../src/auth/user-sessions.js";
import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

let nextCredential = 0;
vi.mock("@emdash-cms/auth/passkey", async (importOriginal) => ({
	...(await importOriginal<typeof import("@emdash-cms/auth/passkey")>()),
	verifyRegistrationResponse: vi.fn(async () => ({
		credentialId: `cred-${++nextCredential}`,
		publicKey: new Uint8Array([1]),
		algorithm: -7,
		counter: 0,
		deviceType: "multiDevice",
		backedUp: true,
		transports: [],
	})),
}));

const { POST: verifyRegistration } =
	await import("../../../src/astro/routes/api/auth/passkey/register/verify.js");

const POLICY = sessionPolicy({ sessions: { secondFactor: "everyone" } });

describe("passkey register verify route", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
		const now = new Date().toISOString();
		await db
			.insertInto("users")
			.values({
				id: "editor-1",
				email: "editor-1@example.com",
				name: "Editor",
				role: 40,
				email_verified: 1,
				created_at: now,
				updated_at: now,
			})
			.execute();
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	async function register(sid: string, secondFactorRequired: boolean) {
		const request = new Request("http://localhost:4321/_emdash/api/auth/passkey/register/verify", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				credential: {
					id: "new",
					rawId: "new",
					type: "public-key",
					response: { clientDataJSON: "AA", attestationObject: "AA" },
				},
			}),
		});
		return verifyRegistration({
			request,
			locals: {
				emdash: { db, config: {} },
				user: { id: "editor-1", role: 40 },
				secondFactorRequired,
			},
			session: { get: vi.fn(async () => ({ id: "editor-1", sid })) },
		} as unknown as Parameters<typeof verifyRegistration>[0]);
	}

	async function secondFactorOf(sid: string) {
		const row = await db
			.selectFrom("_emdash_user_sessions")
			.select("second_factor")
			.where("id", "=", sid)
			.executeTakeFirstOrThrow();
		return row.second_factor;
	}

	it("confirms a session waiting for the passkey step when the user adds their first passkey", async () => {
		const sid = (await createUserSession(db, {
			userId: "editor-1",
			method: "oauth",
			policy: POLICY,
		}))!;

		const response = await register(sid, true);

		expect(response.status).toBe(200);
		expect(await secondFactorOf(sid)).toBe(1);
	});

	it("leaves the session as it was when the user already had a passkey", async () => {
		const first = (await createUserSession(db, {
			userId: "editor-1",
			method: "passkey",
			policy: POLICY,
		}))!;
		expect((await register(first, false)).status).toBe(200);

		const oauth = (await createUserSession(db, {
			userId: "editor-1",
			method: "oauth",
			policy: POLICY,
		}))!;
		expect((await register(oauth, true)).status).toBe(200);
		expect(await secondFactorOf(oauth)).toBe(0);
	});
});
