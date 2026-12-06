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

const userRole = vi.hoisted(() => ({ current: 40 }));

vi.mock("@emdash-cms/auth/adapters/kysely", () => ({
	createKyselyAdapter: vi.fn(() => ({
		getUserById: vi.fn(async (id: string) => ({ id, role: userRole.current, disabled: false })),
		getUserByEmail: vi.fn(),
	})),
}));

import type { CustomAccess } from "../../../src/multisite/custom-access.js";
import { FgaEvaluator } from "../../../src/multisite/fga/evaluator.js";
import {
	formatObject,
	parseObject,
	parseSubject,
	type FgaTuple,
} from "../../../src/multisite/fga/model.js";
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

async function request(
	method: string,
	pathname: string,
	custom: CustomAccess | null,
	tuples?: FgaTuple[],
	role = 40,
) {
	const url = new URL(pathname, "https://homes.example.com");
	const locals: Record<string, unknown> = { emdash: { db: {}, config: {} } };
	userRole.current = role;
	const next = vi.fn(async () => new Response("ok"));
	const response = await runWithContext(
		{
			editMode: false,
			siteId: "site-homes",
			refreshSiteAccount: async () => role,
			customAccessFor: () => custom,
			...(tuples
				? {
						resourceAccess: {
							siteId: "site-homes",
							evaluator: () => evaluatorFor(tuples),
							opensEntry: async () => true,
						},
					}
				: {}),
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

function makeTuple(object: string, relation: string, subject: string): FgaTuple {
	const o = parseObject(object);
	const s = parseSubject(subject);
	if (!o || !s) throw new Error("bad tuple");
	return { object: o, relation, subject: s };
}

function evaluatorFor(tuples: FgaTuple[]): FgaEvaluator {
	return new FgaEvaluator({
		objectTuples: async (object) =>
			tuples.filter((t) => formatObject(t.object) === formatObject(object)),
		siteOrganization: async () => "org1",
		teamMembers: async () => [],
		objectsOfType: async () => [],
	});
}

describe("resource access on a site's requests", () => {
	const tuples = [
		makeTuple("entry:site-homes/stories/01E", "editor", "user:user-1"),
		makeTuple("collection:site-homes/news", "approver", "user:user-1"),
	];

	it("raises a Subscriber to Editor to save the one entry they edit", async () => {
		const { next, locals } = await request(
			"PUT",
			"/_emdash/api/content/stories/01E",
			null,
			tuples,
			10,
		);
		expect(next).toHaveBeenCalledOnce();
		expect(locals.user).toMatchObject({ role: 40 });
	});

	it("changes nothing for other entries, other actions, or without tuples", async () => {
		const other = await request("PUT", "/_emdash/api/content/stories/02F", null, tuples, 10);
		expect(other.locals.user).toMatchObject({ role: 10 });
		const publish = await request(
			"POST",
			"/_emdash/api/content/stories/01E/publish",
			null,
			tuples,
			10,
		);
		expect(publish.locals.user).toMatchObject({ role: 10 });
		const none = await request("PUT", "/_emdash/api/content/stories/01E", null, [], 10);
		expect(none.locals.user).toMatchObject({ role: 10 });
		const off = await request("PUT", "/_emdash/api/content/stories/01E", null, undefined, 10);
		expect(off.locals.user).toMatchObject({ role: 10 });
	});

	it("never lowers a built-in role", async () => {
		const { locals } = await request(
			"DELETE",
			"/_emdash/api/content/stories/01E",
			null,
			tuples,
			40,
		);
		expect(locals.user).toMatchObject({ role: 40 });
	});

	it("lets tuples allow what a custom role refuses", async () => {
		const refused = await request(
			"POST",
			"/_emdash/api/content/news/01E/review/approve",
			careersEditor,
		);
		expect(refused.response.status).toBe(403);
		const allowed = await request(
			"POST",
			"/_emdash/api/content/news/01E/review/approve",
			careersEditor,
			tuples,
		);
		expect(allowed.next).toHaveBeenCalledOnce();
		expect(allowed.locals.user).toMatchObject({ role: 40 });
	});
});
