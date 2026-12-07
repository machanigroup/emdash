import { Role } from "@emdash-cms/auth";
import { createKyselyAdapter, type AuthTables } from "@emdash-cms/auth/adapters/kysely";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	DESKTOP_HANDOFF_CODE_TTL_MS,
	DESKTOP_HANDOFF_COOKIE,
	DESKTOP_HANDOFF_TYPE,
	allowedDesktopRedirects,
	decodePendingHandoff,
	encodePendingHandoff,
	handoffRedirectUrl,
	isCustomSchemeRedirect,
	mintHandoffCode,
	redeemHandoffCode,
} from "../../../src/auth/desktop-handoff.js";
import { OptionsRepository } from "../../../src/database/repositories/options.js";
import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

const REDIRECT = "machanigroup-cms://auth";
const CONFIG = { desktopSignIn: { redirects: [REDIRECT] } };
const STATE = "app-state-0123456789abcdef";
const ORIGIN = "https://cms.example.com";
const ENV = {
	EMDASH_OAUTH_GOOGLE_CLIENT_ID: "client-id",
	EMDASH_OAUTH_GOOGLE_CLIENT_SECRET: "client-secret",
};

function redirect(url: string): Response {
	return new Response(null, { status: 302, headers: { Location: url } });
}

/** The parts of an Astro context that belong to one browser or web view. */
function browser() {
	const jar = new Map<string, string>();
	const options = new Map<string, Record<string, unknown>>();
	return {
		jar,
		options,
		context: {
			cookies: {
				get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
				set: (name: string, value: string, opts: Record<string, unknown>) => {
					jar.set(name, value);
					options.set(name, opts);
				},
				delete: (name: string) => jar.delete(name),
			},
			session: { set: vi.fn(), regenerate: vi.fn(async () => {}) },
		},
	};
}

type Browser = ReturnType<typeof browser>;

describe("desktop handoff codes", () => {
	let db: Kysely<Database>;
	let userId: string;

	beforeEach(async () => {
		db = await setupTestDatabase();
		const adapter = createKyselyAdapter(db as unknown as Kysely<AuthTables>);
		userId = (
			await adapter.createUser({
				email: "editor@example.com",
				role: Role.EDITOR,
				emailVerified: true,
			})
		).id;
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	it("redeems a code once, for the user and state it was minted for", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE });
		expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

		await expect(redeemHandoffCode(db, { code, state: STATE })).resolves.toEqual({
			ok: true,
			userId,
		});
		await expect(redeemHandoffCode(db, { code, state: STATE })).resolves.toEqual({
			ok: false,
			reason: "invalid",
		});
	});

	it("stores only hashes of the code and the state", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE });
		const rows = await db.selectFrom("auth_challenges").selectAll().execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]!.type).toBe(DESKTOP_HANDOFF_TYPE);
		expect(rows[0]!.challenge).not.toContain(code);
		expect(rows[0]!.data).not.toContain(STATE);
	});

	it("expires after 60 seconds, and the expired code is gone", async () => {
		const now = Date.now();
		const code = await mintHandoffCode(db, { userId, state: STATE, now });

		await expect(
			redeemHandoffCode(db, { code, state: STATE, now: now + DESKTOP_HANDOFF_CODE_TTL_MS + 1 }),
		).resolves.toEqual({ ok: false, reason: "expired", userId });
		await expect(redeemHandoffCode(db, { code, state: STATE, now })).resolves.toMatchObject({
			ok: false,
			reason: "invalid",
		});
	});

	it("is still valid just before it expires", async () => {
		const now = Date.now();
		const code = await mintHandoffCode(db, { userId, state: STATE, now });
		await expect(
			redeemHandoffCode(db, { code, state: STATE, now: now + DESKTOP_HANDOFF_CODE_TTL_MS - 1 }),
		).resolves.toEqual({ ok: true, userId });
	});

	it("refuses another state and uses the code up", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE });
		await expect(
			redeemHandoffCode(db, { code, state: "another-state-0123456789" }),
		).resolves.toEqual({ ok: false, reason: "state_mismatch", userId });
		await expect(redeemHandoffCode(db, { code, state: STATE })).resolves.toMatchObject({
			ok: false,
			reason: "invalid",
		});
	});

	it("refuses unknown and malformed codes and states", async () => {
		await mintHandoffCode(db, { userId, state: STATE });
		for (const [code, state] of [
			["A".repeat(43), STATE],
			["short", STATE],
			[undefined, STATE],
			[{ $ne: null }, STATE],
			["A".repeat(43), "x"],
		] as const) {
			await expect(redeemHandoffCode(db, { code, state })).resolves.toMatchObject({
				ok: false,
				reason: "invalid",
			});
		}
	});

	it("does not redeem other challenges such as OAuth states", async () => {
		const code = "B".repeat(43);
		await db
			.insertInto("auth_challenges")
			.values({
				challenge: code,
				type: "oauth",
				user_id: userId,
				data: "{}",
				expires_at: new Date(Date.now() + 60_000).toISOString(),
			})
			.execute();
		await expect(redeemHandoffCode(db, { code, state: STATE })).resolves.toMatchObject({
			ok: false,
		});
	});

	it("removes expired codes when it mints a new one", async () => {
		const now = Date.now();
		await mintHandoffCode(db, { userId, state: STATE, now: now - 10 * 60_000 });
		await mintHandoffCode(db, { userId, state: STATE, now });
		const rows = await db
			.selectFrom("auth_challenges")
			.select("challenge")
			.where("type", "=", DESKTOP_HANDOFF_TYPE)
			.execute();
		expect(rows).toHaveLength(1);
	});
});

describe("desktop redirects", () => {
	it("accepts only custom schemes with no query or fragment", () => {
		expect(isCustomSchemeRedirect(REDIRECT)).toBe(true);
		for (const bad of [
			"https://evil.example/auth",
			"http://localhost/auth",
			"javascript:alert(1)",
			"data:text/html,x",
			"file:///etc/passwd",
			"machanigroup-cms://auth?x=1",
			"machanigroup-cms://auth#x",
			"machanigroup-cms://user:pw@auth",
			"not a url",
		]) {
			expect(isCustomSchemeRedirect(bad), bad).toBe(false);
		}
	});

	it("reads the site's registered redirects and drops web addresses", () => {
		expect(allowedDesktopRedirects({})).toEqual([]);
		expect(
			allowedDesktopRedirects({ desktopSignIn: { redirects: [REDIRECT, "https://evil.example"] } }),
		).toEqual([REDIRECT]);
	});

	it("round-trips a pending sign-in only for a registered redirect", () => {
		const value = encodePendingHandoff(REDIRECT, STATE);
		expect(decodePendingHandoff(CONFIG, value)).toEqual({ redirect: REDIRECT, state: STATE });
		expect(decodePendingHandoff({}, value)).toBeNull();
		expect(
			decodePendingHandoff(CONFIG, encodePendingHandoff("other-app://auth", STATE)),
		).toBeNull();
		expect(decodePendingHandoff(CONFIG, "garbage")).toBeNull();
		expect(decodePendingHandoff(CONFIG, undefined)).toBeNull();
	});

	it("adds the code and state to the redirect", () => {
		const url = new URL(handoffRedirectUrl(REDIRECT, "C".repeat(43), STATE));
		expect(url.protocol).toBe("machanigroup-cms:");
		expect(url.searchParams.get("code")).toBe("C".repeat(43));
		expect(url.searchParams.get("state")).toBe(STATE);
	});
});

describe("desktop sign-in routes", () => {
	let db: Kysely<Database>;
	let userId: string;

	beforeEach(async () => {
		db = await setupTestDatabase();
		await new OptionsRepository(db).set("emdash:setup_complete", true);
		const adapter = createKyselyAdapter(db as unknown as Kysely<AuthTables>);
		userId = (
			await adapter.createUser({
				email: "editor@example.com",
				role: Role.EDITOR,
				emailVerified: true,
			})
		).id;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = input instanceof Request ? input.url : String(input);
				if (url === "https://oauth2.googleapis.com/token") {
					return Response.json({ access_token: "access-token", token_type: "Bearer" });
				}
				if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
					return Response.json({
						sub: "google-1",
						email: "editor@example.com",
						email_verified: true,
						name: "Editor",
						picture: "https://example.com/a.png",
					});
				}
				throw new Error(`Unexpected fetch: ${url}`);
			}),
		);
	});

	afterEach(async () => {
		vi.unstubAllGlobals();
		vi.doUnmock("virtual:emdash/env");
		vi.resetModules();
		await teardownTestDatabase(db);
	});

	async function loadRoutes() {
		vi.resetModules();
		vi.doMock("virtual:emdash/env", () => ({ env: ENV }));
		const [desktopStart, desktopExchange, oauthStart, oauthCallback] = await Promise.all([
			import("../../../src/astro/routes/api/auth/desktop/start.js"),
			import("../../../src/astro/routes/api/auth/desktop/exchange.js"),
			import("../../../src/astro/routes/api/auth/oauth/[provider].js"),
			import("../../../src/astro/routes/api/auth/oauth/[provider]/callback.js"),
		]);
		return {
			desktopStart: desktopStart.GET,
			exchange: desktopExchange.POST,
			oauthStart: oauthStart.GET,
			callback: oauthCallback.GET,
		};
	}

	function ctx(
		b: Browser,
		request: Request,
		extra: Record<string, unknown> = {},
		config: unknown = CONFIG,
	) {
		return {
			request,
			locals: { emdash: { db, config } },
			redirect,
			...b.context,
			...extra,
		} as never;
	}

	async function start(b: Browser, query: string, config: unknown = CONFIG): Promise<Response> {
		const { desktopStart } = await loadRoutes();
		return desktopStart(
			ctx(b, new Request(`${ORIGIN}/_emdash/api/auth/desktop/start?${query}`), {}, config),
		);
	}

	/** Runs the whole browser side and returns where the callback sends the browser. */
	async function signInInBrowser(b: Browser, startQuery?: string): Promise<string> {
		const routes = await loadRoutes();
		let oauthPath = "/_emdash/api/auth/oauth/google";
		if (startQuery !== undefined) {
			const started = await start(b, startQuery);
			oauthPath = started.headers.get("Location") ?? "";
		}
		const oauthUrl = new URL(oauthPath, ORIGIN);
		const toGoogle = await routes.oauthStart(
			ctx(b, new Request(oauthUrl), { params: { provider: "google" } }),
		);
		const state = new URL(toGoogle.headers.get("Location") ?? "").searchParams.get("state");
		const finished = await routes.callback(
			ctx(
				b,
				new Request(`${ORIGIN}/_emdash/api/auth/oauth/google/callback?code=g-code&state=${state}`),
				{ params: { provider: "google" } },
			),
		);
		return finished.headers.get("Location") ?? "";
	}

	async function exchange(
		b: Browser,
		body: Record<string, string>,
		{ form = false, origin = ORIGIN }: { form?: boolean; origin?: string | null } = {},
	): Promise<Response> {
		const { exchange: post } = await loadRoutes();
		const headers: Record<string, string> = {};
		if (origin) headers.Origin = origin;
		let payload: string;
		if (form) {
			headers["Content-Type"] = "application/x-www-form-urlencoded";
			payload = new URLSearchParams(body).toString();
		} else {
			headers["Content-Type"] = "application/json";
			payload = JSON.stringify(body);
		}
		return post(
			ctx(
				b,
				new Request(`${ORIGIN}/_emdash/api/auth/desktop/exchange`, {
					method: "POST",
					headers,
					body: payload,
				}),
			),
		);
	}

	it("hands the sign-in to the app instead of signing the browser in", async () => {
		const systemBrowser = browser();
		const location = await signInInBrowser(
			systemBrowser,
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`,
		);

		const handed = new URL(location);
		expect(`${handed.protocol}//${handed.host}`).toBe(REDIRECT);
		expect(handed.searchParams.get("state")).toBe(STATE);
		expect(systemBrowser.context.session.set).not.toHaveBeenCalled();
		expect(systemBrowser.jar.has(DESKTOP_HANDOFF_COOKIE)).toBe(false);

		const webView = browser();
		const response = await exchange(webView, {
			code: handed.searchParams.get("code")!,
			state: STATE,
		});
		expect(response.status).toBe(204);
		expect(webView.context.session.set).toHaveBeenCalledWith("user", {
			id: userId,
			sid: expect.any(String),
		});

		const audit = await db.selectFrom("audit_logs").selectAll().execute();
		expect(audit.map((row) => [row.action, row.status])).toEqual(
			expect.arrayContaining([
				["desktop_sign_in_code", "success"],
				["desktop_sign_in", "success"],
			]),
		);
	});

	it("refuses a code the second time", async () => {
		const handed = new URL(
			await signInInBrowser(browser(), `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`),
		);
		const body = { code: handed.searchParams.get("code")!, state: STATE };
		expect((await exchange(browser(), body)).status).toBe(204);

		const again = browser();
		const response = await exchange(again, body);
		expect(response.status).toBe(400);
		expect(again.context.session.set).not.toHaveBeenCalled();
	});

	it("sends a form post to the admin, and a failed one to the sign-in page", async () => {
		const handed = new URL(
			await signInInBrowser(browser(), `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`),
		);
		const body = { code: handed.searchParams.get("code")!, state: STATE };

		const ok = await exchange(browser(), body, { form: true });
		expect(ok.status).toBe(303);
		expect(ok.headers.get("Location")).toBe("/_emdash/admin");

		const failed = await exchange(browser(), body, { form: true });
		expect(failed.status).toBe(303);
		expect(failed.headers.get("Location")).toContain("/_emdash/admin/login?error=invalid_code");
	});

	it("refuses an exchange from another origin or with no origin", async () => {
		const handed = new URL(
			await signInInBrowser(browser(), `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`),
		);
		const body = { code: handed.searchParams.get("code")!, state: STATE };
		expect((await exchange(browser(), body, { origin: "https://evil.example" })).status).toBe(403);
		expect((await exchange(browser(), body, { origin: null })).status).toBe(403);
		// Neither attempt used the code up.
		expect((await exchange(browser(), body)).status).toBe(204);
	});

	it("audits a refused exchange", async () => {
		const handed = new URL(
			await signInInBrowser(browser(), `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`),
		);
		const response = await exchange(browser(), {
			code: handed.searchParams.get("code")!,
			state: "attacker-state-0123456789",
		});
		expect(response.status).toBe(400);
		const denied = await db
			.selectFrom("audit_logs")
			.selectAll()
			.where("action", "=", "desktop_sign_in")
			.execute();
		expect(denied.map((row) => row.status)).toEqual(["denied"]);
	});

	it("allows only the registered redirect", async () => {
		for (const bad of [
			"https://evil.example/auth",
			"other-app://auth",
			"machanigroup-cms://auth/x",
		]) {
			const response = await start(browser(), `redirect=${encodeURIComponent(bad)}&state=${STATE}`);
			expect(response.status, bad).toBe(400);
		}
	});

	it("requires a well-formed state", async () => {
		for (const state of ["", "short", "a;b0123456789abcdef"]) {
			const response = await start(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${encodeURIComponent(state)}`,
			);
			expect(response.status, state).toBe(400);
		}
	});

	it("is off until the site registers a redirect", async () => {
		const response = await start(
			browser(),
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`,
			{},
		);
		expect(response.status).toBe(404);
	});

	it("keeps the pending sign-in in an httpOnly cookie that only the auth routes see", async () => {
		const b = browser();
		const response = await start(b, `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`);
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe("/_emdash/api/auth/oauth/google?desktop=1");
		expect(b.options.get(DESKTOP_HANDOFF_COOKIE)).toMatchObject({
			httpOnly: true,
			secure: true,
			sameSite: "lax",
			path: "/_emdash/api/auth/",
		});
	});

	it("rate-limits starting a desktop sign-in", async () => {
		const query = `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`;
		const { desktopStart } = await loadRoutes();
		const request = () =>
			new Request(`${ORIGIN}/_emdash/api/auth/desktop/start?${query}`, {
				headers: { "CF-Connecting-IP": "203.0.113.9" },
			});
		const statuses: number[] = [];
		for (let i = 0; i < 11; i++) {
			statuses.push(
				(
					await desktopStart(
						ctx(browser(), request(), {}, { ...CONFIG, trustedProxyHeaders: ["cf-connecting-ip"] }),
					)
				).status,
			);
		}
		expect(statuses.slice(0, 10).every((s) => s === 302)).toBe(true);
		expect(statuses[10]).toBe(429);
	});

	it("signs the browser in as usual when a normal sign-in follows an unfinished desktop one", async () => {
		const b = browser();
		await start(b, `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`);
		expect(b.jar.has(DESKTOP_HANDOFF_COOKIE)).toBe(true);

		const location = await signInInBrowser(b);
		expect(location).toBe("/_emdash/admin");
		expect(b.context.session.set).toHaveBeenCalled();
	});
});
