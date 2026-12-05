import { clampScopes, DEPLOYMENT_SCOPES, hasScope, Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("astro:middleware", () => ({
	defineMiddleware: (handler: unknown) => handler,
}));

vi.mock("virtual:emdash/auth", () => ({ authenticate: vi.fn() }), { virtual: true });

import { handleApiTokenCreate } from "../../../src/api/handlers/api-tokens.js";
import { onRequest as authMiddleware } from "../../../src/astro/middleware/auth.js";
import { POST as createSiteToken } from "../../../src/astro/routes/api/admin/api-tokens/index.js";
import { POST as createDeploymentToken } from "../../../src/astro/routes/api/multisite/tokens/index.js";
import {
	deploymentTokenExpiryError,
	deploymentTokenUsable,
	MULTISITE_ROUTE_SCOPES,
} from "../../../src/auth/deployment-tokens.js";
import { AuditRepository } from "../../../src/database/repositories/audit.js";
import type { Database } from "../../../src/database/types.js";
import { runWithContext } from "../../../src/request-context.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

type AuthContext = Parameters<typeof authMiddleware>[0];

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const IT_SCOPES = [
	"multisite:read",
	"multisite:sites",
	"multisite:people",
	"multisite:teams",
	"multisite:plugins",
	"multisite:settings",
	"multisite:webhooks",
	"audit:read",
];

describe("deployment scopes", () => {
	it("each multi-site write scope implies multisite:read, and admin grants them all", () => {
		for (const scope of IT_SCOPES.filter((s) => s.startsWith("multisite:"))) {
			expect(hasScope([scope], "multisite:read")).toBe(true);
		}
		expect(hasScope(["audit:read"], "multisite:read")).toBe(false);
		expect(hasScope(["multisite:read"], "multisite:people")).toBe(false);
		expect(hasScope(["multisite:people"], "multisite:teams")).toBe(false);
		for (const scope of IT_SCOPES) expect(hasScope(["admin"], scope)).toBe(true);
	});

	it("all reach the multi-site routes, with admin", () => {
		expect([...MULTISITE_ROUTE_SCOPES].toSorted()).toEqual(
			["admin", ...DEPLOYMENT_SCOPES].toSorted(),
		);
		expect([...DEPLOYMENT_SCOPES].toSorted()).toEqual(IT_SCOPES.toSorted());
	});

	it("are never granted through OAuth or the device flow, even to an Admin", () => {
		expect(clampScopes([...IT_SCOPES, "content:read"], Role.ADMIN)).toEqual(["content:read"]);
	});

	it("requires an expiry within 90 days", () => {
		const now = new Date();
		expect(deploymentTokenExpiryError(["multisite:read"], undefined, now)).toMatch(/expiry/);
		expect(deploymentTokenExpiryError(["audit:read"], inDays(-1), now)).toMatch(/future/);
		expect(deploymentTokenExpiryError(["multisite:people"], inDays(91), now)).toMatch(/90 days/);
		expect(deploymentTokenExpiryError(["multisite:people"], inDays(89), now)).toBeNull();
		expect(deploymentTokenExpiryError(["content:read"], undefined, now)).toBeNull();
	});

	it("stops a token when its holder is no longer an Admin, is disabled, or it has no expiry", () => {
		const expiry = inDays(30);
		expect(deploymentTokenUsable(IT_SCOPES, { role: Role.ADMIN }, expiry)).toBe(true);
		expect(deploymentTokenUsable(IT_SCOPES, { role: Role.EDITOR }, expiry)).toBe(false);
		expect(deploymentTokenUsable(IT_SCOPES, { role: Role.ADMIN, disabled: true }, expiry)).toBe(
			false,
		);
		expect(deploymentTokenUsable(IT_SCOPES, { role: Role.ADMIN }, null)).toBe(false);
		expect(deploymentTokenUsable(["content:read"], { role: Role.EDITOR }, null)).toBe(true);
	});
});

describe("IT dashboard tokens behind the auth middleware", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
		await db
			.insertInto("users")
			.values([
				{
					id: "admin-1",
					email: "admin@example.com",
					name: "Admin",
					role: Role.ADMIN,
					email_verified: 1,
				},
				{
					id: "editor-1",
					email: "editor@example.com",
					name: "Editor",
					role: Role.EDITOR,
					email_verified: 1,
				},
			])
			.execute();
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	async function createToken(scopes: string[], expiresAt?: string, userId = "admin-1") {
		const result = await handleApiTokenCreate(db, userId, {
			name: "mgneb desktop (admin)",
			scopes,
			...(expiresAt ? { expiresAt } : {}),
		});
		if (!result.success) throw new Error(result.error.message);
		return result.data;
	}

	function context(path: string, token: string, method = "GET"): AuthContext {
		const request = new Request(`http://localhost/_emdash/api/${path}`, {
			method,
			headers: { Authorization: `Bearer ${token}` },
		});
		return {
			request,
			url: new URL(request.url),
			params: {},
			locals: { emdash: { db } },
			redirect: vi.fn(),
			session: { get: vi.fn(), set: vi.fn(), destroy: vi.fn() },
		} as unknown as AuthContext;
	}

	async function code(response: Response) {
		return ((await response.json()) as { error: { code: string } }).error.code;
	}

	it("lets an IT dashboard token reach the multi-site routes but not content", async () => {
		const { token } = await createToken(IT_SCOPES, inDays(30));
		const next = vi.fn(async () => new Response("ok"));
		expect((await authMiddleware(context("multisite/people", token), next)).status).toBe(200);
		const blocked = await authMiddleware(context("content/posts", token), next);
		expect(blocked.status).toBe(403);
		expect(await code(blocked)).toBe("INSUFFICIENT_SCOPE");
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("keeps a content token out of the multi-site routes", async () => {
		const { token } = await createToken(["content:read", "content:write"]);
		const next = vi.fn(async () => new Response("ok"));
		const response = await authMiddleware(context("multisite/people", token), next);
		expect(response.status).toBe(403);
		expect(next).not.toHaveBeenCalled();
	});

	it("stops working once its holder loses the Admin role or is disabled", async () => {
		const { token } = await createToken(IT_SCOPES, inDays(30));
		const next = vi.fn(async () => new Response("ok"));
		expect((await authMiddleware(context("multisite/people", token), next)).status).toBe(200);

		await db.updateTable("users").set({ role: Role.EDITOR }).where("id", "=", "admin-1").execute();
		const demoted = await authMiddleware(context("multisite/people", token), next);
		expect(demoted.status).toBe(401);
		expect(await code(demoted)).toBe("INVALID_TOKEN");

		await db
			.updateTable("users")
			.set({ role: Role.ADMIN, disabled: 1 })
			.where("id", "=", "admin-1")
			.execute();
		expect((await authMiddleware(context("multisite/people", token), next)).status).toBe(401);
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("refuses an expired token", async () => {
		const { token, info } = await createToken(IT_SCOPES, inDays(30));
		await db
			.updateTable("_emdash_api_tokens")
			.set({ expires_at: inDays(-1) })
			.where("id", "=", info.id)
			.execute();
		const response = await authMiddleware(context("multisite/people", token), vi.fn());
		expect(response.status).toBe(401);
	});

	it("records the token in audit entries written during the request", async () => {
		const { token, info } = await createToken(IT_SCOPES, inDays(30));
		const response = await runWithContext({ editMode: false }, () =>
			authMiddleware(context("multisite/people/user-2/sessions", token, "DELETE"), async () => {
				await new AuditRepository(db).log({ action: "session_revoke", actorId: "admin-1" });
				return new Response("ok");
			}),
		);
		expect(response.status).toBe(200);
		const [entry] = (await new AuditRepository(db).findMany()).items;
		expect(entry).toMatchObject({
			action: "session_revoke",
			actorId: "admin-1",
			actorTokenId: info.id,
			actorTokenName: "mgneb desktop (admin)",
		});
	});

	it("leaves the token out of entries a session writes", async () => {
		await runWithContext({ editMode: false }, () =>
			new AuditRepository(db).log({ action: "session_revoke", actorId: "admin-1" }),
		);
		const [entry] = (await new AuditRepository(db).findMany()).items;
		expect(entry).toMatchObject({ actorTokenId: null, actorTokenName: null });
	});
});

describe("issuing IT dashboard tokens", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
		await db
			.insertInto("users")
			.values([
				{
					id: "admin-1",
					email: "admin@example.com",
					name: "Admin",
					role: Role.ADMIN,
					email_verified: 1,
				},
				{
					id: "editor-1",
					email: "editor@example.com",
					name: "Editor",
					role: Role.EDITOR,
					email_verified: 1,
				},
			])
			.execute();
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	function post(body: unknown, locals: Record<string, unknown>) {
		const request = new Request("http://localhost/_emdash/api/x", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		return { request, url: new URL(request.url), params: {}, locals } as never;
	}

	const adminHost = (userId: string, role: number, extra: Record<string, unknown> = {}) => ({
		user: { id: userId, role },
		emdash: { db },
		emdashMultiSite: {
			router: { controlAccounts: db, controlPlane: db },
			config: { multiSite: {} },
		},
		...extra,
	});

	const body = (expiresAt?: string) => ({
		name: "mgneb desktop",
		scopes: IT_SCOPES,
		...(expiresAt ? { expiresAt } : {}),
	});

	it("lets a Deployment Admin create one on the admin host", async () => {
		const response = await createDeploymentToken(
			post(body(inDays(30)), adminHost("admin-1", Role.ADMIN)),
		);
		expect(response.status).toBe(201);
		const data = (
			(await response.json()) as { data: { token: string; info: { scopes: string[] } } }
		).data;
		expect(data.token).toMatch(/^ec_pat_/);
		expect(data.info.scopes).toEqual(IT_SCOPES);
	});

	it("refuses anyone who isn't a Deployment Admin", async () => {
		const response = await createDeploymentToken(
			post(body(inDays(30)), adminHost("editor-1", Role.ADMIN)),
		);
		expect(response.status).toBe(403);
	});

	it("refuses a request made with a token, even an admin one", async () => {
		const response = await createDeploymentToken(
			post(body(inDays(30)), adminHost("admin-1", Role.ADMIN, { tokenScopes: ["admin"] })),
		);
		expect(response.status).toBe(403);
	});

	it("requires an expiry at most 90 days ahead", async () => {
		const locals = adminHost("admin-1", Role.ADMIN);
		expect((await createDeploymentToken(post(body(), locals))).status).toBe(400);
		expect((await createDeploymentToken(post(body(inDays(120)), locals))).status).toBe(400);
	});

	it("on a single site, needs an Admin and an expiry", async () => {
		const editor = { user: { id: "editor-1", role: Role.EDITOR }, emdash: { db } };
		expect((await createSiteToken(post(body(inDays(30)), editor))).status).toBe(403);
		const admin = { user: { id: "admin-1", role: Role.ADMIN }, emdash: { db } };
		expect((await createSiteToken(post(body(), admin))).status).toBe(400);
		expect((await createSiteToken(post(body(inDays(120)), admin))).status).toBe(400);
		expect((await createSiteToken(post(body(inDays(30)), admin))).status).toBe(201);
	});

	it("refuses them on a site of a multi-site deployment", async () => {
		const admin = { user: { id: "admin-1", role: Role.ADMIN }, emdash: { db } };
		const response = await runWithContext({ editMode: false, siteId: "site-1" }, () =>
			createSiteToken(post(body(inDays(30)), admin)),
		);
		expect(response.status).toBe(403);
	});
});
