import { Role } from "@emdash-cms/auth";
import { createKyselyAdapter, type AuthTables } from "@emdash-cms/auth/adapters/kysely";
import type { Kysely } from "kysely";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
	DESKTOP_CONFIRM_TTL_MS,
	DESKTOP_HANDOFF_CODE_TTL_MS,
	DESKTOP_HANDOFF_TYPE,
	DESKTOP_PENDING_TYPE,
	allowedDesktopRedirects,
	createConfirmation,
	handoffRedirectUrl,
	hashChallenge,
	isPrivateUseRedirect,
	mintHandoffCode,
	pkceChallenge,
	redeemHandoffCode,
	savePendingDesktop,
	takeConfirmation,
	takePendingDesktop,
} from "../../../src/auth/desktop-handoff.js";
import { OptionsRepository } from "../../../src/database/repositories/options.js";
import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

const REDIRECT = "machanigroup-cms://auth";
const CONFIG = { desktopSignIn: { redirects: [REDIRECT] } };
const STATE = "app-state-0123456789abcdef";
const VERIFIER = "dBjftJeZ4CVP-mJ0nlQZTimSrIsKuDLhEnxLYaljk4KAsP1WK3cn7RFwKFdwZfQ";
const CHALLENGE = "lcILcCmjSxLwBJ30CL_RvnoUN5xvt3AtnB4FUdfru5c";
const PKCE = `&code_challenge=${CHALLENGE}&code_challenge_method=S256`;
const ORIGIN = "https://cms.example.com";
const ENV = {
	EMDASH_OAUTH_GOOGLE_CLIENT_ID: "client-id",
	EMDASH_OAUTH_GOOGLE_CLIENT_SECRET: "client-secret",
};

let CHALLENGE_HASH = "";
beforeAll(async () => {
	CHALLENGE_HASH = await hashChallenge(CHALLENGE);
});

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
		const code = await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE }),
		).resolves.toEqual({
			ok: true,
			userId,
		});
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE }),
		).resolves.toEqual({
			ok: false,
			reason: "invalid",
		});
	});

	it("stores only hashes of the code and the state", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		const rows = await db.selectFrom("auth_challenges").selectAll().execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]!.type).toBe(DESKTOP_HANDOFF_TYPE);
		expect(rows[0]!.challenge).not.toContain(code);
		expect(rows[0]!.data).not.toContain(STATE);
	});

	it("expires after 60 seconds, and the expired code is gone", async () => {
		const now = Date.now();
		const code = await mintHandoffCode(db, {
			userId,
			state: STATE,
			challengeHash: CHALLENGE_HASH,
			now,
		});

		await expect(
			redeemHandoffCode(db, {
				code,
				verifier: VERIFIER,
				state: STATE,
				now: now + DESKTOP_HANDOFF_CODE_TTL_MS + 1,
			}),
		).resolves.toEqual({ ok: false, reason: "expired", userId });
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE, now }),
		).resolves.toMatchObject({
			ok: false,
			reason: "invalid",
		});
	});

	it("is still valid just before it expires", async () => {
		const now = Date.now();
		const code = await mintHandoffCode(db, {
			userId,
			state: STATE,
			challengeHash: CHALLENGE_HASH,
			now,
		});
		await expect(
			redeemHandoffCode(db, {
				code,
				verifier: VERIFIER,
				state: STATE,
				now: now + DESKTOP_HANDOFF_CODE_TTL_MS - 1,
			}),
		).resolves.toEqual({ ok: true, userId });
	});

	it("refuses another state and uses the code up", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: "another-state-0123456789" }),
		).resolves.toEqual({ ok: false, reason: "state_mismatch", userId });
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE }),
		).resolves.toMatchObject({
			ok: false,
			reason: "invalid",
		});
	});

	it("refuses unknown and malformed codes and states", async () => {
		await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		for (const [code, state] of [
			["A".repeat(43), STATE],
			["short", STATE],
			[undefined, STATE],
			[{ $ne: null }, STATE],
			["A".repeat(43), "x"],
		] as const) {
			await expect(
				redeemHandoffCode(db, { code, verifier: VERIFIER, state }),
			).resolves.toMatchObject({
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
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE }),
		).resolves.toMatchObject({
			ok: false,
		});
	});

	it("computes the S256 challenge as unpadded base64url SHA-256", async () => {
		await expect(pkceChallenge(VERIFIER)).resolves.toBe(CHALLENGE);
	});

	it("refuses a wrong verifier and uses the code up", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		await expect(
			redeemHandoffCode(db, { code, state: STATE, verifier: "x".repeat(43) }),
		).resolves.toEqual({ ok: false, reason: "verifier_mismatch", userId });
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE }),
		).resolves.toMatchObject({ ok: false, reason: "invalid" });
	});

	it("refuses a missing or malformed verifier without looking the code up", async () => {
		const code = await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		for (const verifier of [undefined, "", "short", "a".repeat(129), `${"a".repeat(42)}!`]) {
			await expect(redeemHandoffCode(db, { code, state: STATE, verifier })).resolves.toEqual({
				ok: false,
				reason: "invalid",
			});
		}
		await expect(
			redeemHandoffCode(db, { code, verifier: VERIFIER, state: STATE }),
		).resolves.toEqual({ ok: true, userId });
	});

	it("stores the challenge only as a hash", async () => {
		await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH });
		const row = await db.selectFrom("auth_challenges").selectAll().executeTakeFirstOrThrow();
		expect(row.data).not.toContain(CHALLENGE);
	});

	it("removes expired codes when it mints a new one", async () => {
		const now = Date.now();
		await mintHandoffCode(db, {
			userId,
			state: STATE,
			challengeHash: CHALLENGE_HASH,
			now: now - 10 * 60_000,
		});
		await mintHandoffCode(db, { userId, state: STATE, challengeHash: CHALLENGE_HASH, now });
		const rows = await db
			.selectFrom("auth_challenges")
			.select("challenge")
			.where("type", "=", DESKTOP_HANDOFF_TYPE)
			.execute();
		expect(rows).toHaveLength(1);
	});
});

describe("desktop redirects", () => {
	it("accepts only private-use schemes with no query or fragment", () => {
		expect(isPrivateUseRedirect(REDIRECT)).toBe(true);
		expect(isPrivateUseRedirect("com.example.app:/auth")).toBe(true);
		for (const bad of [
			"https://evil.example/auth",
			"http://localhost/auth",
			"javascript:alert(1)",
			"data:text/html,x",
			"file:///etc/passwd",
			"x-safari-https://evil.example",
			"googlechrome://evil.example",
			"myapp://auth",
			"machanigroup-cms://auth?x=1",
			"machanigroup-cms://auth#x",
			"machanigroup-cms://user:pw@auth",
			"not a url",
		]) {
			expect(isPrivateUseRedirect(bad), bad).toBe(false);
		}
	});

	it("reads the site's registered redirects and drops anything else", () => {
		expect(allowedDesktopRedirects({})).toEqual([]);
		expect(
			allowedDesktopRedirects({
				desktopSignIn: { redirects: [REDIRECT, "https://evil.example", "googlechrome://x"] },
			}),
		).toEqual([REDIRECT]);
	});

	it("adds the code and state to the redirect", () => {
		const url = new URL(handoffRedirectUrl(REDIRECT, "C".repeat(43), STATE));
		expect(url.protocol).toBe("machanigroup-cms:");
		expect(url.searchParams.get("code")).toBe("C".repeat(43));
		expect(url.searchParams.get("state")).toBe(STATE);
	});
});

describe("pending desktop sign-ins and confirmations", () => {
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

	const request = { redirect: REDIRECT, state: STATE, challenge: CHALLENGE };

	it("keeps a pending sign-in server-side, keyed by the OAuth state, and hands it out once", async () => {
		await savePendingDesktop(db, "oauth-state-1", request);
		const row = await db.selectFrom("auth_challenges").selectAll().executeTakeFirstOrThrow();
		expect(row.type).toBe(DESKTOP_PENDING_TYPE);
		expect(row.challenge).not.toContain("oauth-state-1");
		expect(row.data).not.toContain(CHALLENGE);

		await expect(takePendingDesktop(db, CONFIG, "other-oauth-state")).resolves.toBeNull();
		await expect(takePendingDesktop(db, CONFIG, "oauth-state-1")).resolves.toEqual({
			redirect: REDIRECT,
			state: STATE,
			challengeHash: CHALLENGE_HASH,
		});
		await expect(takePendingDesktop(db, CONFIG, "oauth-state-1")).resolves.toBeNull();
	});

	it("drops a pending sign-in whose redirect the site no longer allows", async () => {
		await savePendingDesktop(db, "oauth-state-2", request);
		await expect(takePendingDesktop(db, {}, "oauth-state-2")).resolves.toBeNull();
	});

	it("hands a confirmation out once, and not after it expires", async () => {
		const now = Date.now();
		const token = await createConfirmation(
			db,
			{ userId, redirect: REDIRECT, state: STATE, challengeHash: CHALLENGE_HASH },
			now,
		);
		await expect(takeConfirmation(db, CONFIG, token, now)).resolves.toEqual({
			userId,
			redirect: REDIRECT,
			state: STATE,
			challengeHash: CHALLENGE_HASH,
		});
		await expect(takeConfirmation(db, CONFIG, token, now)).resolves.toBeNull();

		const late = await createConfirmation(
			db,
			{ userId, redirect: REDIRECT, state: STATE, challengeHash: CHALLENGE_HASH },
			now,
		);
		await expect(
			takeConfirmation(db, CONFIG, late, now + DESKTOP_CONFIRM_TTL_MS + 1),
		).resolves.toBeNull();
		await expect(takeConfirmation(db, CONFIG, "garbage", now)).resolves.toBeNull();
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
		const [desktopStart, desktopExchange, desktopConfirm, oauthStart, oauthCallback] =
			await Promise.all([
				import("../../../src/astro/routes/api/auth/desktop/start.js"),
				import("../../../src/astro/routes/api/auth/desktop/exchange.js"),
				import("../../../src/astro/routes/api/auth/desktop/confirm.js"),
				import("../../../src/astro/routes/api/auth/oauth/[provider].js"),
				import("../../../src/astro/routes/api/auth/oauth/[provider]/callback.js"),
			]);
		return {
			desktopStart: desktopStart.GET,
			exchange: desktopExchange.POST,
			confirm: desktopConfirm.POST,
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

	/** The browser side up to the callback: the callback's response and Google's URL. */
	async function toCallback(
		b: Browser,
		startQuery?: string,
	): Promise<{ response: Response; googleUrl: URL }> {
		const routes = await loadRoutes();
		let oauthPath = "/_emdash/api/auth/oauth/google";
		if (startQuery !== undefined) {
			const started = await start(b, startQuery);
			oauthPath = started.headers.get("Location") ?? "";
		}
		const toGoogle = await routes.oauthStart(
			ctx(b, new Request(new URL(oauthPath, ORIGIN)), { params: { provider: "google" } }),
		);
		const googleUrl = new URL(toGoogle.headers.get("Location") ?? "");
		const state = googleUrl.searchParams.get("state");
		const response = await routes.callback(
			ctx(
				b,
				new Request(`${ORIGIN}/_emdash/api/auth/oauth/google/callback?code=g-code&state=${state}`),
				{ params: { provider: "google" } },
			),
		);
		return { response, googleUrl };
	}

	function confirmToken(html: string): string {
		const match = /name="token" value="([^"]+)"/.exec(html);
		if (!match) throw new Error("no confirmation token on the page");
		return match[1]!;
	}

	async function confirm(
		b: Browser,
		token: string,
		decision = "continue",
		origin: string | null = ORIGIN,
	): Promise<Response> {
		const { confirm: post } = await loadRoutes();
		const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
		if (origin) headers.Origin = origin;
		return post(
			ctx(
				b,
				new Request(`${ORIGIN}/_emdash/api/auth/desktop/confirm`, {
					method: "POST",
					headers,
					body: new URLSearchParams({ token, decision }).toString(),
				}),
			),
		);
	}

	/** Where the page that answers Continue sends the browser: its meta refresh, the same as its Open link. */
	async function openedUrl(response: Response): Promise<string> {
		expect(response.status).toBe(200);
		expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
		const html = await response.text();
		const refresh = /<meta http-equiv="refresh" content="0;url=([^"]+)">/.exec(html)?.[1];
		const link = /<a class="btn primary" href="([^"]+)">/.exec(html)?.[1];
		expect(refresh).toBeDefined();
		expect(link).toBe(refresh);
		return refresh!.replaceAll("&amp;", "&");
	}

	/** Runs the whole browser side, confirming, and returns where the browser is sent. */
	async function signInInBrowser(b: Browser, startQuery?: string): Promise<string> {
		const { response } = await toCallback(b, startQuery);
		if (startQuery === undefined) return response.headers.get("Location") ?? "";
		expect(response.status).toBe(200);
		return openedUrl(await confirm(b, confirmToken(await response.text())));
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
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
		);

		const handed = new URL(location);
		expect(`${handed.protocol}//${handed.host}`).toBe(REDIRECT);
		expect(handed.searchParams.get("state")).toBe(STATE);
		expect(systemBrowser.context.session.set).not.toHaveBeenCalled();

		const webView = browser();
		const response = await exchange(webView, {
			code: handed.searchParams.get("code")!,
			state: STATE,
			code_verifier: VERIFIER,
		});
		expect(response.status).toBe(204);
		expect(webView.context.session.set).toHaveBeenCalledWith("user", {
			id: userId,
			sid: expect.any(String),
		});

		const audit = await db.selectFrom("audit_logs").selectAll().execute();
		expect(audit.map((row) => [row.action, row.status])).toEqual(
			expect.arrayContaining([
				["desktop_sign_in_confirm", "success"],
				["desktop_sign_in_code", "success"],
				["desktop_sign_in", "success"],
			]),
		);
	});

	it("refuses a code the second time", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const body = {
			code: handed.searchParams.get("code")!,
			state: STATE,
			code_verifier: VERIFIER,
		};
		expect((await exchange(browser(), body)).status).toBe(204);

		const again = browser();
		const response = await exchange(again, body);
		expect(response.status).toBe(400);
		expect(again.context.session.set).not.toHaveBeenCalled();
	});

	it("sends a form post to the admin, and a failed one to the sign-in page", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const body = {
			code: handed.searchParams.get("code")!,
			state: STATE,
			code_verifier: VERIFIER,
		};

		const ok = await exchange(browser(), body, { form: true });
		expect(ok.status).toBe(303);
		expect(ok.headers.get("Location")).toBe("/_emdash/admin");

		const failed = await exchange(browser(), body, { form: true });
		expect(failed.status).toBe(303);
		expect(failed.headers.get("Location")).toContain("/_emdash/admin/login?error=invalid_code");
	});

	it("refuses an exchange from another origin or with no origin", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const body = {
			code: handed.searchParams.get("code")!,
			state: STATE,
			code_verifier: VERIFIER,
		};
		expect((await exchange(browser(), body, { origin: "https://evil.example" })).status).toBe(403);
		expect((await exchange(browser(), body, { origin: null })).status).toBe(403);
		// Neither attempt used the code up.
		expect((await exchange(browser(), body)).status).toBe(204);
	});

	it("audits a refused exchange", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const response = await exchange(browser(), {
			code: handed.searchParams.get("code")!,
			state: "attacker-state-0123456789",
			code_verifier: VERIFIER,
		});
		expect(response.status).toBe(400);
		const denied = await db
			.selectFrom("audit_logs")
			.selectAll()
			.where("action", "=", "desktop_sign_in")
			.execute();
		expect(denied.map((row) => row.status)).toEqual(["denied"]);
	});

	it("refuses an exchange without the verifier, then accepts the right one", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const code = handed.searchParams.get("code")!;
		const missing = browser();
		expect((await exchange(missing, { code, state: STATE })).status).toBe(400);
		expect(missing.context.session.set).not.toHaveBeenCalled();
		expect(
			(await exchange(browser(), { code, state: STATE, code_verifier: VERIFIER })).status,
		).toBe(204);
	});

	it("refuses and audits a wrong verifier, which uses the code up", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const code = handed.searchParams.get("code")!;
		const intercepted = browser();
		const wrong = await exchange(intercepted, {
			code,
			state: STATE,
			code_verifier: "attacker-verifier-".padEnd(43, "x"),
		});
		expect(wrong.status).toBe(400);
		expect(intercepted.context.session.set).not.toHaveBeenCalled();
		expect(
			(await exchange(browser(), { code, state: STATE, code_verifier: VERIFIER })).status,
		).toBe(400);
		const rows = await db
			.selectFrom("audit_logs")
			.select(["status", "details"])
			.where("action", "=", "desktop_sign_in")
			.execute();
		expect(rows[0]).toMatchObject({ status: "denied" });
		expect(rows[0]!.details).toContain("verifier_mismatch");
	});

	it("requires an S256 code challenge to start", async () => {
		const base = `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}`;
		for (const extra of [
			"",
			`&code_challenge=${CHALLENGE}`,
			`&code_challenge=${CHALLENGE}&code_challenge_method=plain`,
			"&code_challenge=short&code_challenge_method=S256",
		]) {
			const response = await start(browser(), base + extra);
			expect(response.status, extra).toBe(400);
		}
	});

	it("allows only the registered redirect", async () => {
		for (const bad of [
			"https://evil.example/auth",
			"other-app://auth",
			"machanigroup-cms://auth/x",
		]) {
			const response = await start(
				browser(),
				`redirect=${encodeURIComponent(bad)}&state=${STATE}${PKCE}`,
			);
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
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			{},
		);
		expect(response.status).toBe(404);
	});

	it("keeps the pending sign-in server-side, sets no desktop cookie, and always shows Google's account chooser", async () => {
		const b = browser();
		const started = await start(
			b,
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
		);
		expect(started.status).toBe(302);
		const oauthPath = started.headers.get("Location") ?? "";
		expect(oauthPath.startsWith("/_emdash/api/auth/oauth/google?desktop=1&")).toBe(true);
		expect([...b.jar.keys()]).toEqual([]);

		const { googleUrl } = await toCallback(
			browser(),
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
		);
		expect(googleUrl.searchParams.get("prompt")).toBe("select_account");
	});

	it("shows a confirmation page and mints nothing until the person continues", async () => {
		const { response } = await toCallback(
			browser(),
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toContain("text/html");
		expect(response.headers.get("X-Frame-Options")).toBe("DENY");
		const html = await response.text();
		expect(html).toContain("editor@<wbr>example<wbr>.com");
		const codes = await db
			.selectFrom("auth_challenges")
			.select("type")
			.where("type", "=", DESKTOP_HANDOFF_TYPE)
			.execute();
		expect(codes).toEqual([]);
	});

	it("sends nothing to the app when the person cancels, and the token can't be reused", async () => {
		const b = browser();
		const { response } = await toCallback(
			b,
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
		);
		const token = confirmToken(await response.text());
		const cancelled = await confirm(b, token, "cancel");
		expect(cancelled.status).toBe(200);
		expect(cancelled.headers.get("Location")).toBeNull();
		const again = await confirm(b, token);
		expect(again.status).toBe(400);
		expect(again.headers.get("Location")).toBeNull();
	});

	it("refuses a confirmation posted from another origin", async () => {
		const b = browser();
		const { response } = await toCallback(
			b,
			`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
		);
		const token = confirmToken(await response.text());
		expect((await confirm(b, token, "continue", "https://evil.example")).status).toBe(403);
		expect((await confirm(b, token, "continue", null)).status).toBe(403);
		// Neither attempt used the confirmation up.
		const ok = await confirm(b, token);
		expect(await openedUrl(ok)).toContain("machanigroup-cms://auth?");
	});

	it("refuses an OAuth start that claims a desktop sign-in with a bad request", async () => {
		const { oauthStart } = await loadRoutes();
		const response = await oauthStart(
			ctx(
				browser(),
				new Request(
					`${ORIGIN}/_emdash/api/auth/oauth/google?desktop=1&redirect=${encodeURIComponent("https://evil.example")}&state=${STATE}${PKCE}`,
				),
				{ params: { provider: "google" } },
			),
		);
		expect(response.headers.get("Location")).toContain("error=invalid_request");
		const pending = await db
			.selectFrom("auth_challenges")
			.select("type")
			.where("type", "=", DESKTOP_PENDING_TYPE)
			.execute();
		expect(pending).toEqual([]);
	});

	it("refuses a JSON exchange that isn't sent as application/json", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		const { exchange: post } = await loadRoutes();
		const response = await post(
			ctx(
				browser(),
				new Request(`${ORIGIN}/_emdash/api/auth/desktop/exchange`, {
					method: "POST",
					headers: { Origin: ORIGIN, "Content-Type": "text/plain" },
					body: JSON.stringify({
						code: handed.searchParams.get("code"),
						state: STATE,
						code_verifier: VERIFIER,
					}),
				}),
			),
		);
		expect(response.status).toBe(400);
	});

	it("audits and counts an exchange for a disabled account", async () => {
		const handed = new URL(
			await signInInBrowser(
				browser(),
				`redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`,
			),
		);
		await db.updateTable("users").set({ disabled: 1 }).where("id", "=", userId).execute();
		const response = await exchange(browser(), {
			code: handed.searchParams.get("code")!,
			state: STATE,
			code_verifier: VERIFIER,
		});
		expect(response.status).toBe(403);
		const rows = await db
			.selectFrom("audit_logs")
			.select(["status", "details"])
			.where("action", "=", "desktop_sign_in")
			.execute();
		expect(rows[0]).toMatchObject({ status: "denied" });
		expect(rows[0]!.details).toContain("account_disabled");
	});

	it("rate-limits starting a desktop sign-in", async () => {
		const query = `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`;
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
		await toCallback(browser(), `redirect=${encodeURIComponent(REDIRECT)}&state=${STATE}${PKCE}`);

		const location = await signInInBrowser(b);
		expect(location).toBe("/_emdash/admin");
		expect(b.context.session.set).toHaveBeenCalled();
	});
});
