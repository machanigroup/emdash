import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("virtual:emdash/auth", () => ({ authenticate: vi.fn() }));
vi.mock("virtual:emdash/config", () => ({ default: {} }));
vi.mock("astro:middleware", () => ({
	defineMiddleware: (handler: unknown) => handler,
}));

vi.mock("../../../src/api/handlers/api-tokens.js", () => ({
	resolveApiToken: vi.fn(async () => ({ userId: "user-1", scopes: ["admin"], tokenId: "t1" })),
	resolveOAuthToken: vi.fn(async () => null),
}));

vi.mock("@emdash-cms/auth/adapters/kysely", () => ({
	createKyselyAdapter: vi.fn(() => ({
		getUserById: vi.fn(async (id: string) => ({ id, role: 40, disabled: false })),
		getUserByEmail: vi.fn(),
	})),
}));

import type { CustomAccess } from "../../../src/multisite/custom-access.js";
import { runWithContext } from "../../../src/request-context.js";

type AuthMiddlewareModule = typeof import("../../../src/astro/middleware/auth.js");

let onRequest: AuthMiddlewareModule["onRequest"];

beforeAll(async () => {
	({ onRequest } = await import("../../../src/astro/middleware/auth.js"));
});

const careersEditor: CustomAccess = {
	roles: [{ id: "r1", name: "Careers editor" }],
	collections: { careers: ["view", "create", "edit", "publish"] },
	media: "none",
	settings: "none",
};

async function request(method: string, pathname: string, custom: CustomAccess | null) {
	const url = new URL(pathname, "https://homes.example.com");
	const locals: Record<string, unknown> = { emdash: { db: {}, config: {} } };
	const next = vi.fn(async () => new Response("ok"));
	const response = await runWithContext(
		{
			editMode: false,
			siteId: "site-homes",
			refreshSiteAccount: async () => 40,
			customAccessFor: () => custom,
		},
		() =>
			onRequest(
				{
					url,
					request: new Request(url, { method, headers: { Authorization: "Bearer ec_pat_x" } }),
					locals,
					cookies: { get: () => undefined },
					session: { get: vi.fn(async () => undefined), set: vi.fn(), destroy: vi.fn() },
					redirect: (location: string) =>
						new Response(null, { status: 302, headers: { Location: location } }),
				} as unknown as Parameters<AuthMiddlewareModule["onRequest"]>[0],
				next,
			),
	);
	return { response, next, locals };
}

describe("custom roles on a site's requests", () => {
	it("refuses a collection the role has no grant on, with 403", async () => {
		const { response, next } = await request("GET", "/_emdash/api/content/stories", careersEditor);
		expect(next).not.toHaveBeenCalled();
		expect(response.status).toBe(403);
	});

	it("refuses an action the role leaves out", async () => {
		const { response, next } = await request(
			"DELETE",
			"/_emdash/api/content/careers/01J",
			careersEditor,
		);
		expect(next).not.toHaveBeenCalled();
		expect(response.status).toBe(403);
	});

	it("runs a granted request at the level the grant needs", async () => {
		const publish = await request(
			"POST",
			"/_emdash/api/content/careers/01J/publish",
			careersEditor,
		);
		expect(publish.next).toHaveBeenCalledOnce();
		expect(publish.locals.user).toMatchObject({ id: "user-1", role: 40 });

		const read = await request("GET", "/_emdash/api/content/careers", careersEditor);
		expect(read.locals.user).toMatchObject({ role: 20 });

		const settings = await request("GET", "/_emdash/api/settings", careersEditor);
		expect(settings.locals.user).toMatchObject({ role: 20 });
	});

	it("leaves built-in roles alone", async () => {
		const { next, locals } = await request("GET", "/_emdash/api/content/stories", null);
		expect(next).toHaveBeenCalledOnce();
		expect(locals.user).toMatchObject({ role: 40 });
	});
});
