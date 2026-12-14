import { DEPLOYMENT_SCOPES, hasScope } from "@emdash-cms/auth";
import { describe, expect, it, vi } from "vitest";

vi.mock("virtual:emdash/storage", () => ({ createStorage: null }), { virtual: true });

/**
 * Every call to the scope check, so the tests can tell that a route went
 * through it, with which scope, and with the request (for the audit log's IP).
 */
const scopeChecks = vi.hoisted(() => [] as Array<{ scope: string; request: unknown }>);
vi.mock(import("../../../src/api/multisite-route.js"), async (importOriginal) => {
	const actual = await importOriginal();
	return {
		...actual,
		multiSiteRequest: (...args: Parameters<typeof actual.multiSiteRequest>) => {
			scopeChecks.push({ scope: args[1], request: args[2] });
			return actual.multiSiteRequest(...args);
		},
	};
});

/**
 * The token scope each multi-site route method requires. A route that isn't
 * part of the IT dashboard's areas requires `admin`. Adding a route file
 * without an entry here fails the first test.
 */
const ROUTE_SCOPES: Record<string, Record<string, string>> = {
	"audit.ts": { GET: "audit:read" },
	"connections/[id].ts": { DELETE: "admin" },
	"connections/index.ts": { GET: "admin" },
	"for-me.ts": { GET: "admin" },
	"group-media/[id]/file.ts": { PUT: "admin" },
	"group-media/[id]/index.ts": { GET: "admin", PATCH: "admin", DELETE: "admin" },
	"group-media/[id]/usage.ts": { GET: "admin" },
	"group-media/admins.ts": { POST: "admin", DELETE: "admin" },
	"group-media/brand-kit/[orgId].ts": { GET: "admin", PUT: "admin" },
	"group-media/bulk.ts": { POST: "admin" },
	"group-media/index.ts": { GET: "admin", POST: "admin" },
	"group-media/overview.ts": { GET: "admin" },
	"health.ts": { GET: "multisite:read" },
	"insights.ts": { GET: "admin" },
	"invitations/[email]/index.ts": {
		GET: "multisite:people",
		PUT: "multisite:people",
		DELETE: "multisite:people",
	},
	"invitations/[email]/resend.ts": { POST: "multisite:people" },
	"invitations/index.ts": { GET: "multisite:people" },
	"media-sources.ts": { GET: "admin" },
	"notifications.ts": { GET: "admin" },
	"orgs/[orgId]/access/check.ts": { GET: "multisite:read" },
	"orgs/[orgId]/access/import-roles.ts": { GET: "multisite:read" },
	"orgs/[orgId]/access/index.ts": {
		GET: "multisite:read",
		POST: "multisite:access",
		DELETE: "multisite:access",
	},
	"orgs/[orgId]/collections.ts": { GET: "multisite:read" },
	"orgs/[orgId]/index.ts": { GET: "multisite:read", PATCH: "multisite:sites" },
	"orgs/[orgId]/invite-email.ts": { GET: "multisite:read", POST: "multisite:settings" },
	"orgs/[orgId]/invites/[email].ts": { DELETE: "multisite:people" },
	"orgs/[orgId]/invites/[email]/resend.ts": { POST: "multisite:people" },
	"orgs/[orgId]/members/[userId].ts": { PATCH: "multisite:people", DELETE: "multisite:people" },
	"orgs/[orgId]/members/index.ts": { POST: "multisite:people" },
	"orgs/[orgId]/roles/[roleId]/assignments/[assignmentId].ts": { DELETE: "multisite:people" },
	"orgs/[orgId]/roles/[roleId]/assignments/index.ts": { POST: "multisite:people" },
	"orgs/[orgId]/roles/[roleId]/index.ts": { PUT: "multisite:people", DELETE: "multisite:people" },
	"orgs/[orgId]/roles/index.ts": { GET: "multisite:read", POST: "multisite:people" },
	"orgs/[orgId]/sites.ts": { POST: "multisite:sites" },
	"orgs/[orgId]/teams/[teamId]/index.ts": { PATCH: "multisite:teams", DELETE: "multisite:teams" },
	"orgs/[orgId]/teams/[teamId]/members/[userId].ts": {
		PUT: "multisite:teams",
		DELETE: "multisite:teams",
	},
	"orgs/[orgId]/teams/index.ts": { GET: "multisite:read", POST: "multisite:teams" },
	"orgs/index.ts": { GET: "multisite:read", POST: "multisite:sites" },
	"people/[userId]/sessions.ts": { DELETE: "multisite:people" },
	"people/index.ts": { GET: "multisite:read" },
	"roles.ts": { GET: "multisite:read" },
	"plugin-store/check.ts": { POST: "multisite:plugins" },
	"plugin-store/index.ts": { GET: "multisite:read" },
	"plugin-store/listings/[slug].ts": { PATCH: "admin" },
	"plugin-store/repos.ts": { POST: "admin", DELETE: "admin" },
	"plugin-store/sites/[siteId]/[slug].ts": {
		POST: "multisite:plugins",
		DELETE: "multisite:plugins",
	},
	"plugin-store/sites/[siteId]/index.ts": { GET: "multisite:read" },
	"plugin-store/token.ts": { PUT: "admin", DELETE: "admin" },
	"refs.ts": { GET: "multisite:read" },
	"sites/[siteId]/import-accounts.ts": { POST: "multisite:people" },
	"sites/[siteId]/index.ts": { PATCH: "multisite:sites" },
	"sites/[siteId]/logo.ts": { PUT: "multisite:sites", POST: "multisite:sites" },
	"sites/[siteId]/media.ts": { GET: "admin" },
	"sites/[siteId]/revisions/[revisionId]/rollback.ts": { GET: "admin", POST: "admin" },
	"sites/[siteId]/roles/[userId].ts": { PUT: "multisite:people", DELETE: "multisite:people" },
	"sites/index.ts": { GET: "multisite:read" },
};

/** Token management refuses every token, whatever its scopes. */
const SESSION_ONLY: Record<string, string[]> = {
	"tokens/index.ts": ["GET", "POST"],
	"tokens/[id].ts": ["DELETE"],
};

/** Public: Group library files are served without signing in, as their URLs are published. */
const PUBLIC = new Set(["group-media/file/[...key].ts"]);

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
type Handler = (context: unknown) => Promise<Response>;

const modules = import.meta.glob<Record<string, unknown>>(
	"../../../src/astro/routes/api/multisite/**/*.ts",
);
const PREFIX = "../../../src/astro/routes/api/multisite/";

async function loadRoutes() {
	const routes: Array<{ file: string; method: string; handler: Handler }> = [];
	for (const [path, load] of Object.entries(modules)) {
		const mod = await load();
		for (const method of METHODS) {
			if (typeof mod[method] === "function") {
				routes.push({ file: path.slice(PREFIX.length), method, handler: mod[method] as Handler });
			}
		}
	}
	return routes;
}

const PARAMS = {
	orgId: "org-1",
	siteId: "site-1",
	userId: "user-2",
	teamId: "team-1",
	roleId: "role-1",
	assignmentId: "assignment-1",
	email: "someone@example.com",
	slug: "plugin",
	id: "item-1",
	key: "file.png",
	revisionId: "rev-1",
};

function context(
	method: string,
	tokenScopes: string[] | undefined,
	tokenId = tokenScopes ? "token-1" : undefined,
) {
	const request = new Request("https://admin.example.com/_emdash/api/multisite/x?userId=user-2", {
		method,
		headers: { "Content-Type": "application/json", "X-EmDash-Request": "1" },
		...(method === "GET" || method === "DELETE" ? {} : { body: "{}" }),
	});
	return {
		request,
		url: new URL(request.url),
		params: PARAMS,
		locals: {
			user: { id: "admin-1", role: 50, disabled: false },
			...(tokenScopes ? { tokenScopes, tokenId } : {}),
			emdashMultiSite: {
				router: {},
				config: { multiSite: { adminUrl: "https://admin.example.com" } },
			},
			emdash: {},
		},
		redirect: vi.fn(),
		cookies: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
	};
}

/** The error code of the response, or "threw" when the handler failed past its checks on the stub. */
async function outcome(handler: Handler, ctx: unknown): Promise<string> {
	try {
		const response = await handler(ctx);
		if (response.status < 400) return String(response.status);
		const body = (await response
			.clone()
			.json()
			.catch(() => null)) as {
			error?: { code?: string };
		} | null;
		return body?.error?.code ?? String(response.status);
	} catch {
		return "threw";
	}
}

/** Every scope a token could hold that doesn't grant `required`. */
function scopesWithout(required: string): string[] {
	return [
		...DEPLOYMENT_SCOPES,
		"content:read",
		"content:write",
		"settings:manage",
		"media:write",
	].filter((scope) => !hasScope([scope], required));
}

describe("multi-site route token scopes", async () => {
	const routes = await loadRoutes();
	const scoped = routes.filter((route) => !SESSION_ONLY[route.file] && !PUBLIC.has(route.file));

	it("names a scope for every multi-site route method", () => {
		const found = Object.fromEntries(
			Object.entries(Object.groupBy(scoped, (route) => route.file)).map(([file, list]) => [
				file,
				Object.fromEntries(
					(list ?? []).map((route) => [route.method, ROUTE_SCOPES[file]?.[route.method]]),
				),
			]),
		);
		expect(found).toEqual(ROUTE_SCOPES);
		expect(
			routes
				.filter((route) => SESSION_ONLY[route.file])
				.map((r) => r.file + " " + r.method)
				.toSorted(),
		).toEqual(
			Object.entries(SESSION_ONLY)
				.flatMap(([file, methods]) => methods.map((m) => file + " " + m))
				.toSorted(),
		);
	});

	describe.each(
		scoped.map((route) => ({ ...route, scope: ROUTE_SCOPES[route.file]![route.method]! })),
	)("$method $file needs $scope", ({ method, handler, scope }) => {
		it("refuses a token without the scope", async () => {
			expect(await outcome(handler, context(method, scopesWithout(scope)))).toBe(
				"INSUFFICIENT_SCOPE",
			);
		});

		it("lets a token with the scope past the scope check", async () => {
			expect(await outcome(handler, context(method, [scope]))).not.toBe("INSUFFICIENT_SCOPE");
		});

		it("lets an admin token and a session past the scope check", async () => {
			expect(await outcome(handler, context(method, ["admin"]))).not.toBe("INSUFFICIENT_SCOPE");
			expect(await outcome(handler, context(method, undefined))).not.toBe("INSUFFICIENT_SCOPE");
		});

		it("refuses an OAuth (ec_oat_) token, even an admin one", async () => {
			const oauth = context(method, ["admin"], "oauth:approved-for-one-site");
			expect(await outcome(handler, oauth)).toBe("OAUTH_TOKEN_NOT_ALLOWED");
			const withScopes = context(
				method,
				[scope, ...DEPLOYMENT_SCOPES],
				"oauth:approved-for-one-site",
			);
			expect(await outcome(handler, withScopes)).toBe("OAUTH_TOKEN_NOT_ALLOWED");
		});
	});

	describe.each(routes.filter((route) => !PUBLIC.has(route.file)))(
		"$method $file",
		({ file, method, handler }) => {
			it("goes through the scope check with its scope and the request", async () => {
				scopeChecks.length = 0;
				const ctx = context(method, undefined);
				await outcome(handler, ctx);
				expect(scopeChecks[0]).toEqual({
					scope: SESSION_ONLY[file] ? "admin" : ROUTE_SCOPES[file]?.[method],
					request: ctx.request,
				});
			});
		},
	);

	it("finds every route file under api/multisite", () => {
		const files = Object.keys(modules).map((path) => path.slice(PREFIX.length));
		expect(files.toSorted()).toEqual(
			[...Object.keys(ROUTE_SCOPES), ...Object.keys(SESSION_ONLY), ...PUBLIC].toSorted(),
		);
	});

	describe.each(routes.filter((route) => SESSION_ONLY[route.file]))(
		"$method $file",
		({ method, handler }) => {
			it("refuses every token, even an admin one", async () => {
				expect(await outcome(handler, context(method, ["admin"]))).toBe("FORBIDDEN");
				expect(await outcome(handler, context(method, [...DEPLOYMENT_SCOPES]))).toBe("FORBIDDEN");
			});
		},
	);
});
