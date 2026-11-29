import { AsyncLocalStorage } from "node:async_hooks";

import type { APIRoute } from "astro";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

vi.mock("astro:middleware", () => ({
	defineMiddleware: (handler: unknown) => handler,
}));

const { VIRTUAL_CONFIG, requests, connections, router } = vi.hoisted(() => {
	const requestScope = { current: null as { getStore(): unknown } | null };
	const opener = {
		open: null as null | ((owner: unknown) => unknown),
	};
	const owner = () => requestScope.current?.getStore();
	const adminConfig = {
		database: { entrypoint: "test", config: { binding: "CONTROL" }, type: "postgres" },
		migrations: { runtime: "check", dev: "check" },
		siteUrl: "https://admin.example.com",
		sessions: { secondFactor: "everyone" as string },
		multiSite: {
			adminUrl: "https://admin.example.com",
			controlPlane: { binding: "CONTROL" },
			databases: {},
		},
	};
	return {
		VIRTUAL_CONFIG: adminConfig,
		requests: requestScope,
		connections: opener,
		router: {
			get controlPlane() {
				return opener.open!(owner());
			},
			get controlAccounts() {
				return opener.open!(owner());
			},
			controlPlaneOptions: { binding: "CONTROL" },
			adminConfig,
			adminHostname: "admin.example.com",
			resolve: vi.fn(async () => null),
			siteById: vi.fn(async () => null),
			activeSites: vi.fn(async () => []),
		},
	};
});

vi.mock("virtual:emdash/config", () => ({ default: VIRTUAL_CONFIG }), { virtual: true });
vi.mock(
	"virtual:emdash/dialect",
	() => ({
		createDialect: vi.fn(),
		createCoalescingDialect: undefined,
		createRequestScopedDb: vi.fn(() => ({
			db: connections.open!(requests.current?.getStore()),
			commit: () => {},
			close: () => {},
		})),
	}),
	{ virtual: true },
);
vi.mock("virtual:emdash/auth", () => ({ authenticate: undefined }), { virtual: true });
vi.mock("virtual:emdash/media-providers", () => ({ mediaProviders: [] }), { virtual: true });
vi.mock("virtual:emdash/plugins", () => ({ plugins: [] }), { virtual: true });
vi.mock(
	"virtual:emdash/sandbox-runner",
	() => ({ createSandboxRunner: null, sandboxBypassed: false, sandboxEnabled: false }),
	{ virtual: true },
);
vi.mock("virtual:emdash/sandboxed-plugins", () => ({ sandboxedPlugins: [] }), { virtual: true });
vi.mock("virtual:emdash/storage", () => ({ createStorage: null }), { virtual: true });
vi.mock("virtual:emdash/wait-until", () => ({ waitUntil: undefined }), { virtual: true });
vi.mock("virtual:emdash/scheduler", () => ({ createScheduler: null }), { virtual: true });

vi.mock("../../../src/emdash-runtime.js", async () => {
	const { getRequestContext } = await import("../../../src/request-context.js");
	return {
		DB_INIT_DEADLINE_MS: 30_000,
		EmDashRuntime: {
			releaseSite: vi.fn(),
			// The runtime keeps the connection opened while it started, as a
			// connection-backed adapter's per-isolate singleton does.
			create: vi.fn(async () => {
				const singleton = connections.open!(requests.current?.getStore());
				const runtime = {
					storage: null,
					rooms: null,
					get db() {
						return getRequestContext()?.db ?? singleton;
					},
				};
				return new Proxy(runtime, {
					get: (target, prop, receiver) =>
						prop in target || prop === "then"
							? Reflect.get(target, prop, receiver)
							: () => undefined,
				});
			}),
		},
	};
});
vi.mock("../../../src/loader.js", () => ({ getDb: vi.fn() }));
vi.mock("../../../src/astro/middleware/site.js", () => ({
	CONTROL_PLANE_SITE_ID: "control-plane",
	getSiteRouter: () => router,
}));
vi.mock("../../../src/multisite/repository.js", () => ({
	listSitesForUser: vi.fn(async () => []),
	acceptOrgInvites: vi.fn(async () => 0),
	isOrgAdmin: vi.fn(async () => true),
}));

import onRequest from "../../../src/astro/middleware.js";
import { onRequest as authMiddleware } from "../../../src/astro/middleware/auth.js";
import { GET as listPasskeys } from "../../../src/astro/routes/api/auth/passkey/index.js";
import { POST as authenticationOptions } from "../../../src/astro/routes/api/auth/passkey/options.js";
import { POST as registrationOptions } from "../../../src/astro/routes/api/auth/passkey/register/options.js";

const store = globalThis as Record<symbol, unknown>;
const HANG_MS = 1_000;

describe("passkey routes on the shared admin host", () => {
	let db: Kysely<Database>;
	const requestScope = new AsyncLocalStorage<string>();
	let requestCount = 0;

	beforeEach(async () => {
		delete store[Symbol.for("emdash:runtime-holder")];
		delete store[Symbol.for("emdash:runtime-holder@sites")];
		db = await setupTestDatabase();
		requests.current = requestScope;
		// A connection belongs to the request that opened it: a query from any
		// other request never answers, as on Cloudflare Workers.
		connections.open = (owner) =>
			db.withPlugin({
				transformQuery: (args) => args.node,
				transformResult: (args) =>
					requestScope.getStore() === owner ? Promise.resolve(args.result) : new Promise(() => {}),
			});
		const now = new Date().toISOString();
		await db
			.insertInto("users")
			.values({
				id: "user-ravi",
				email: "ravi@example.com",
				name: "Ravi",
				role: 10,
				email_verified: 1,
				created_at: now,
				updated_at: now,
			})
			.execute();
		await db
			.insertInto("_emdash_user_sessions")
			.values({
				id: "sid-1",
				user_id: "user-ravi",
				method: "oauth",
				second_factor: 0,
				created_at: now,
				last_seen_at: now,
				expires_at: new Date(Date.now() + 86_400_000).toISOString(),
			})
			.execute();
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	function request(path: string, route: APIRoute, method: "GET" | "POST" = "GET") {
		const url = new URL(path, "https://admin.example.com");
		const context = {
			request:
				method === "GET"
					? new Request(url)
					: new Request(url, {
							method: "POST",
							headers: { "X-EmDash-Request": "1", "Content-Type": "application/json" },
							body: "{}",
						}),
			url,
			cookies: {
				get: (name: string) => (name === "astro-session" ? { value: "cookie" } : undefined),
				set: vi.fn(),
				headers: () => [],
			},
			locals: {} as Record<string, unknown>,
			redirect: vi.fn(),
			isPrerendered: false,
			session: {
				get: vi.fn(async () => ({ id: "user-ravi", sid: "sid-1" })),
				set: vi.fn(),
				destroy: vi.fn(),
			},
		};
		requestCount++;
		const response = requestScope.run(`request-${requestCount}`, () =>
			onRequest(context as never, () =>
				authMiddleware(context as never, () => route(context as never) as Promise<Response>),
			),
		);
		return Promise.race([
			response,
			new Promise<"hung">((resolve) => setTimeout(resolve, HANG_MS, "hung")),
		]);
	}

	it.each(["everyone", "admins"])(
		"lists passkeys with secondFactor %s after another request started the control plane",
		async (secondFactor) => {
			VIRTUAL_CONFIG.sessions.secondFactor = secondFactor;
			expect(await request("/_emdash/api/auth/passkey", listPasskeys)).not.toBe("hung");

			const response = await request("/_emdash/api/auth/passkey", listPasskeys);

			expect(response).not.toBe("hung");
			expect((response as Response).status).toBe(200);
			expect(await (response as Response).json()).toMatchObject({ data: { items: [] } });
		},
	);

	it.each(["everyone", "admins"])(
		"starts adding a first passkey with secondFactor %s after another request started the control plane",
		async (secondFactor) => {
			VIRTUAL_CONFIG.sessions.secondFactor = secondFactor;
			expect(await request("/_emdash/api/auth/passkey", listPasskeys)).not.toBe("hung");

			const response = await request(
				"/_emdash/api/auth/passkey/register/options",
				registrationOptions,
				"POST",
			);

			expect(response).not.toBe("hung");
			expect((response as Response).status).toBe(200);
			expect(await (response as Response).json()).toMatchObject({
				data: { options: { challenge: expect.any(String) } },
			});
		},
	);

	it("starts a passkey sign-in after another request started the control plane", async () => {
		VIRTUAL_CONFIG.sessions.secondFactor = "everyone";
		expect(await request("/_emdash/api/auth/passkey", listPasskeys)).not.toBe("hung");

		const response = await request(
			"/_emdash/api/auth/passkey/options",
			authenticationOptions,
			"POST",
		);

		expect(response).not.toBe("hung");
		expect((response as Response).status).toBe(200);
	});
});
