import { AsyncLocalStorage } from "node:async_hooks";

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
		siteScoped: true,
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
		createRequestScopedDb: vi.fn((opts: { config?: { binding?: string } }) => {
			const owner = requests.current?.getStore();
			if (opts.config?.binding !== "SITE") {
				return { db: connections.open!(owner), commit: () => {}, close: () => {} };
			}
			return connections.siteScoped ? { db: { site: "scoped", owner } } : null;
		}),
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
			create: vi.fn(async (deps: { config?: { database?: { config?: { binding?: string } } } }) => {
				const owner = requests.current?.getStore();
				const singleton =
					deps.config?.database?.config?.binding === "SITE"
						? { site: "singleton", owner }
						: connections.open!(owner);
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
vi.mock("../../../src/multisite/identity.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../src/multisite/identity.js")>()),
	findControlPlaneUser: vi.fn(async (_db: unknown, id: string) => ({
		id,
		email: "asha@example.com",
		name: "Asha",
		avatarUrl: null,
		role: 50,
		emailVerified: false,
		disabled: false,
	})),
	syncSiteUser: vi.fn(async () => {}),
	ensureSiteSetUp: vi.fn(async () => {}),
}));
vi.mock("../../../src/auth/user-sessions.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../src/auth/user-sessions.js")>()),
	verifySessionUser: vi.fn(async () => ({ status: "valid", id: "session-1", secondFactor: true })),
}));
vi.mock("../../../src/multisite/repository.js", () => ({
	listSitesForUser: vi.fn(async () => []),
	acceptOrgInvites: vi.fn(async () => 0),
	isOrgAdmin: vi.fn(async () => true),
}));

import onRequest from "../../../src/astro/middleware.js";
import type { RequestSite } from "../../../src/astro/middleware/site.js";
import { getRequestContext } from "../../../src/request-context.js";

const store = globalThis as Record<symbol, unknown>;

const SITE: RequestSite = {
	siteId: "site-svasa",
	orgId: "org-svasa",
	name: "Svasa Life",
	config: {
		database: { entrypoint: "test", config: { binding: "SITE" }, type: "postgres" },
		migrations: { runtime: "check", dev: "check" },
	},
};

describe("the selected site on the shared admin host", () => {
	let db: Kysely<Database>;
	const requestScope = new AsyncLocalStorage<string>();
	let requestCount = 0;

	beforeEach(async () => {
		delete store[Symbol.for("emdash:runtime-holder")];
		delete store[Symbol.for("emdash:runtime-holder@sites")];
		db = await setupTestDatabase();
		requests.current = requestScope;
		connections.siteScoped = true;
		connections.open = (owner) =>
			db.withPlugin({
				transformQuery: (args) => args.node,
				transformResult: (args) =>
					requestScope.getStore() === owner ? Promise.resolve(args.result) : new Promise(() => {}),
			});
		router.siteById.mockImplementation(async (id: string) => (id === SITE.siteId ? SITE : null));
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	/** An admin request on the selected site; resolves the database the site's runtime reads. */
	async function siteDatabaseSeenByRoute() {
		const url = new URL(
			`/_emdash/admin/content/posts?site=${SITE.siteId}`,
			"https://admin.example.com",
		);
		const locals = {} as Record<string, unknown>;
		const context = {
			request: new Request(url),
			url,
			cookies: {
				get: (name: string) => (name === "astro-session" ? { value: "s" } : undefined),
				set: vi.fn(),
				headers: () => [],
			},
			locals,
			redirect: vi.fn(),
			isPrerendered: false,
			session: { get: vi.fn(async () => ({ id: "user-asha" })), set: vi.fn(), destroy: vi.fn() },
		};
		requestCount++;
		const owner = `request-${requestCount}`;
		let seen: unknown = "not reached";
		await requestScope.run(owner, () =>
			onRequest(context as never, async () => {
				seen = getRequestContext()?.db;
				return new Response("ok");
			}),
		);
		return { owner, seen };
	}

	it("runs on the site's own database where the adapter has no request scope", async () => {
		connections.siteScoped = false;

		const { owner, seen } = await siteDatabaseSeenByRoute();
		expect(seen).toEqual({ site: "singleton", owner });
	});
});
