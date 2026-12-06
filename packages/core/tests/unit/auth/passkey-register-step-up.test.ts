import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRESH_SIGN_IN_MAX_AGE_MS } from "../../../src/auth/deployment-token-guard.js";
import { sessionPolicy } from "../../../src/auth/user-sessions.js";
import { AuditRepository } from "../../../src/database/repositories/audit.js";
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

const { POST: registerOptions } =
	await import("../../../src/astro/routes/api/auth/passkey/register/options.js");
const { POST: registerVerify } =
	await import("../../../src/astro/routes/api/auth/passkey/register/verify.js");
const { DELETE: removePasskey, PATCH: renamePasskey } =
	await import("../../../src/astro/routes/api/auth/passkey/[id].js");

const CLIENT_IP = "203.0.113.9";
const config = { trustedProxyHeaders: ["x-real-ip"] };
const POLICY = sessionPolicy({ sessions: { secondFactor: "everyone" } });

describe("adding a passkey needs a fresh sign-in", () => {
	let db: Kysely<Database>;
	let sessionCount = 0;

	beforeEach(async () => {
		db = await setupTestDatabase();
		const now = new Date().toISOString();
		await db
			.insertInto("users")
			.values({
				id: "admin-1",
				email: "admin-1@example.com",
				name: "Admin",
				role: 50,
				email_verified: 1,
				created_at: now,
				updated_at: now,
			})
			.execute();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await teardownTestDatabase(db);
	});

	/** A session that signed in with `method` `ageMs` ago, as the session store hands it to routes. */
	async function signedIn(method: string, ageMs = 0) {
		const sid = `session-${(sessionCount += 1)}`;
		const created = new Date(Date.now() - ageMs).toISOString();
		await db
			.insertInto("_emdash_user_sessions")
			.values({
				id: sid,
				user_id: "admin-1",
				method,
				second_factor: method === "passkey" ? 1 : 0,
				ip: null,
				user_agent: null,
				created_at: created,
				last_seen_at: created,
				expires_at: new Date(Date.now() + POLICY.maxAgeMs).toISOString(),
				revoked_at: null,
			})
			.execute();
		return { sid, session: { get: vi.fn(async () => ({ id: "admin-1", sid })) } };
	}

	function context(
		path: string,
		session: unknown,
		init: { method?: string; body?: unknown; params?: Record<string, string> } = {},
		locals: Record<string, unknown> = {},
	) {
		const request = new Request(`http://localhost:4321/_emdash/api/auth/passkey/${path}`, {
			method: init.method ?? "POST",
			headers: { "Content-Type": "application/json", "X-Real-IP": CLIENT_IP },
			...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
		});
		return {
			request,
			url: new URL(request.url),
			params: init.params ?? {},
			locals: { emdash: { db, config }, user: { id: "admin-1", role: 50 }, ...locals },
			session,
		} as never;
	}

	const credential = {
		credential: {
			id: "new",
			rawId: "new",
			type: "public-key",
			response: { clientDataJSON: "AA", attestationObject: "AA" },
		},
		name: "Work laptop",
	};

	async function verify(session: unknown, locals: Record<string, unknown> = {}) {
		return registerVerify(context("register/verify", session, { body: credential }, locals));
	}

	async function errorCode(response: Response) {
		return ((await response.json()) as { error: { code: string } }).error.code;
	}

	async function passkeyCount() {
		const row = await db
			.selectFrom("credentials")
			.select((eb) => eb.fn.countAll<number>().as("count"))
			.where("user_id", "=", "admin-1")
			.executeTakeFirstOrThrow();
		return Number(row.count);
	}

	async function auditEntries() {
		return (await new AuditRepository(db).findMany()).items;
	}

	it.each(["passkey", "oauth", "magic_link"])(
		"lets a session that signed in with %s in the last 5 minutes add passkeys",
		async (method) => {
			const { session } = await signedIn(method, 60_000);
			expect(
				(await registerOptions(context("register/options", session, { body: {} }))).status,
			).toBe(200);
			expect((await verify(session)).status).toBe(200);
			expect((await verify(session)).status).toBe(200);
			expect(await passkeyCount()).toBe(2);
		},
	);

	it("refuses a session older than 5 minutes, for the first passkey and for another one", async () => {
		const stale = await signedIn("oauth", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
		const options = await registerOptions(context("register/options", stale.session, { body: {} }));
		expect(options.status).toBe(403);
		expect(await errorCode(options)).toBe("REAUTHENTICATION_REQUIRED");
		expect(await errorCode(await verify(stale.session))).toBe("REAUTHENTICATION_REQUIRED");
		expect(await passkeyCount()).toBe(0);

		const fresh = await signedIn("passkey");
		expect((await verify(fresh.session)).status).toBe(200);

		const staleAgain = await signedIn("passkey", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
		expect(await errorCode(await verify(staleAgain.session))).toBe("REAUTHENTICATION_REQUIRED");
		expect(await passkeyCount()).toBe(1);
	});

	it.each(["handoff", "external", "legacy"])(
		"refuses a %s session, which doesn't prove the person is present",
		async (method) => {
			const { session } = await signedIn(method);
			expect(await errorCode(await verify(session))).toBe("REAUTHENTICATION_REQUIRED");
		},
	);

	it("refuses a session without a session record and a revoked one", async () => {
		const noRecord = { get: vi.fn(async () => ({ id: "admin-1" })) };
		expect(await errorCode(await verify(noRecord))).toBe("REAUTHENTICATION_REQUIRED");

		const { sid, session } = await signedIn("passkey");
		await db
			.updateTable("_emdash_user_sessions")
			.set({ revoked_at: new Date().toISOString() })
			.where("id", "=", sid)
			.execute();
		expect(await errorCode(await verify(session))).toBe("REAUTHENTICATION_REQUIRED");
	});

	it("doesn't confirm a waiting second factor from a stale sign-in", async () => {
		const { sid, session } = await signedIn("oauth", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
		const response = await verify(session, { secondFactorRequired: true });
		expect(await errorCode(response)).toBe("REAUTHENTICATION_REQUIRED");
		const row = await db
			.selectFrom("_emdash_user_sessions")
			.select("second_factor")
			.where("id", "=", sid)
			.executeTakeFirstOrThrow();
		expect(row.second_factor).toBe(0);
	});

	it("audits adding and removing a passkey, with who, the IP and the passkey", async () => {
		const { session } = await signedIn("passkey");
		const added = (await (await verify(session)).json()) as { data: { passkey: { id: string } } };
		const other = (await (await verify(session)).json()) as { data: { passkey: { id: string } } };

		const removed = await removePasskey(
			context(other.data.passkey.id, session, {
				method: "DELETE",
				params: { id: other.data.passkey.id },
			}),
		);
		expect(removed.status).toBe(200);

		const entries = await auditEntries();
		const expected = {
			actorId: "admin-1",
			actorIp: CLIENT_IP,
			resourceType: "passkey",
			details: { name: "Work laptop" },
		};
		expect(
			entries.filter((entry) => entry.action === "passkey_add").map((entry) => entry.resourceId),
		).toEqual(expect.arrayContaining([added.data.passkey.id, other.data.passkey.id]));
		expect(entries.find((entry) => entry.action === "passkey_add")).toMatchObject(expected);
		expect(entries.find((entry) => entry.action === "passkey_remove")).toMatchObject({
			...expected,
			resourceId: other.data.passkey.id,
		});
	});

	async function addPasskey(session: unknown, name = "Work laptop") {
		const response = await registerVerify(
			context("register/verify", session, { body: { ...credential, name } }),
		);
		expect(response.status).toBe(200);
		return ((await response.json()) as { data: { passkey: { id: string } } }).data.passkey.id;
	}

	function remove(session: unknown, id: string) {
		return removePasskey(context(id, session, { method: "DELETE", params: { id } }));
	}

	describe("removing a passkey", () => {
		it("needs a fresh sign-in too, and records the refused attempt", async () => {
			const fresh = await signedIn("passkey");
			const first = await addPasskey(fresh.session);
			await addPasskey(fresh.session);

			const stale = await signedIn("oauth", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
			const refused = await remove(stale.session, first);
			expect(refused.status).toBe(403);
			expect(await errorCode(refused)).toBe("REAUTHENTICATION_REQUIRED");
			expect(await passkeyCount()).toBe(2);

			const denied = (await auditEntries()).filter((entry) => entry.status === "denied");
			expect(denied).toEqual([
				expect.objectContaining({
					action: "passkey_remove",
					actorId: "admin-1",
					actorIp: CLIENT_IP,
					resourceType: "passkey",
					resourceId: first,
					details: { reason: "reauthentication_required" },
				}),
			]);

			expect((await remove(fresh.session, first)).status).toBe(200);
			expect(await passkeyCount()).toBe(1);
		});

		it.each(["handoff", "external", "legacy"])("refuses a %s session", async (method) => {
			const fresh = await signedIn("passkey");
			const first = await addPasskey(fresh.session);
			await addPasskey(fresh.session);
			const { session } = await signedIn(method);
			expect(await errorCode(await remove(session, first))).toBe("REAUTHENTICATION_REQUIRED");
			expect(await passkeyCount()).toBe(2);
		});

		it("keeps the passkey when its audit entry can't be saved", async () => {
			const { session } = await signedIn("passkey");
			const first = await addPasskey(session);
			await addPasskey(session);

			vi.spyOn(console, "error").mockImplementation(() => undefined);
			vi.spyOn(AuditRepository.prototype, "log").mockRejectedValueOnce(
				new Error("database is busy"),
			);
			expect((await remove(session, first)).status).toBe(500);
			expect(await passkeyCount()).toBe(2);
			expect((await auditEntries()).filter((entry) => entry.action === "passkey_remove")).toEqual(
				[],
			);
		});
	});

	describe("refused attempts to add a passkey", () => {
		it("are audited as denied, without the name", async () => {
			const stale = await signedIn("passkey", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
			await registerOptions(
				context("register/options", stale.session, { body: { name: "Attacker key" } }),
			);
			await verify(stale.session);

			const denied = (await auditEntries()).filter((entry) => entry.status === "denied");
			expect(denied).toHaveLength(2);
			for (const entry of denied) {
				expect(entry).toMatchObject({
					action: "passkey_add",
					actorId: "admin-1",
					actorIp: CLIENT_IP,
					resourceType: "passkey",
					resourceId: null,
					details: { reason: "reauthentication_required" },
				});
			}
		});

		it("still get the fresh sign-in answer when the audit write fails", async () => {
			const stale = await signedIn("passkey", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
			vi.spyOn(console, "error").mockImplementation(() => undefined);
			vi.spyOn(AuditRepository.prototype, "log").mockRejectedValueOnce(
				new Error("database is busy"),
			);
			expect(await errorCode(await verify(stale.session))).toBe("REAUTHENTICATION_REQUIRED");
		});
	});

	it("saves no passkey when its audit entry can't be saved", async () => {
		const { session } = await signedIn("passkey");
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.spyOn(AuditRepository.prototype, "log").mockRejectedValueOnce(new Error("database is busy"));
		expect((await verify(session)).status).toBe(500);
		expect(await passkeyCount()).toBe(0);
		expect((await auditEntries()).filter((entry) => entry.action === "passkey_add")).toEqual([]);

		// The same session can try again, and the passkey is saved with its entry.
		expect((await verify(session)).status).toBe(200);
		expect(await passkeyCount()).toBe(1);
	});

	describe("passkey names", () => {
		const tooLong = "a".repeat(101);
		const unprintable = [
			"Work\u0007laptop",
			"Work\nlaptop",
			"Work\u2028laptop",
			"Work\u2029laptop",
		];

		it("accept up to 100 printable characters", async () => {
			const { session } = await signedIn("passkey");
			const id = await addPasskey(session, "a".repeat(100));
			const renamed = await renamePasskey(
				context(id, session, { method: "PATCH", params: { id }, body: { name: "Café key 2" } }),
			);
			expect(renamed.status).toBe(200);
		});

		it.each([tooLong, ...unprintable])("refuse %j when adding a passkey", async (name) => {
			const { session } = await signedIn("passkey");
			const options = await registerOptions(
				context("register/options", session, { body: { name } }),
			);
			expect(options.status).toBe(400);
			const verified = await registerVerify(
				context("register/verify", session, { body: { ...credential, name } }),
			);
			expect(verified.status).toBe(400);
			expect(await passkeyCount()).toBe(0);
		});

		it.each([tooLong, ...unprintable])("refuse %j when renaming a passkey", async (name) => {
			const { session } = await signedIn("passkey");
			const id = await addPasskey(session);
			const renamed = await renamePasskey(
				context(id, session, { method: "PATCH", params: { id }, body: { name } }),
			);
			expect(renamed.status).toBe(400);
			const row = await db
				.selectFrom("credentials")
				.select("name")
				.where("id", "=", id)
				.executeTakeFirstOrThrow();
			expect(row.name).toBe("Work laptop");
		});
	});
});
