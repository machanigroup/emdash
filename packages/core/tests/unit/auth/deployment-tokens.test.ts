import { clampScopes, DEPLOYMENT_SCOPES, hasScope, Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("astro:middleware", () => ({
	defineMiddleware: (handler: unknown) => handler,
}));

vi.mock("virtual:emdash/auth", () => ({ authenticate: vi.fn() }), { virtual: true });

import { handleApiTokenCreate } from "../../../src/api/handlers/api-tokens.js";
import { onRequest as authMiddleware } from "../../../src/astro/middleware/auth.js";
import { DELETE as revokeSiteToken } from "../../../src/astro/routes/api/admin/api-tokens/[id].js";
import { POST as createSiteToken } from "../../../src/astro/routes/api/admin/api-tokens/index.js";
import {
	DELETE as revokeAccess,
	POST as grantAccess,
} from "../../../src/astro/routes/api/multisite/orgs/[orgId]/access/index.js";
import { DELETE as revokeDeploymentToken } from "../../../src/astro/routes/api/multisite/tokens/[id].js";
import { POST as createDeploymentToken } from "../../../src/astro/routes/api/multisite/tokens/index.js";
import { FRESH_SIGN_IN_MAX_AGE_MS } from "../../../src/auth/deployment-token-guard.js";
import {
	deploymentTokenExpiryError,
	deploymentTokenUsable,
	MULTISITE_ROUTE_SCOPES,
} from "../../../src/auth/deployment-tokens.js";
import { AuditRepository } from "../../../src/database/repositories/audit.js";
import type { Database } from "../../../src/database/types.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { runWithContext } from "../../../src/request-context.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

type AuthContext = Parameters<typeof authMiddleware>[0];

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const IT_SCOPES = [
	"multisite:read",
	"multisite:sites",
	"multisite:people",
	"multisite:access",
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

	const CLIENT_IP = "203.0.113.7";
	const config = { trustedProxyHeaders: ["x-real-ip"] };

	/** A session that signed in with `method` `ageMs` ago, as the session store hands it to routes. */
	let sessionCount = 0;

	async function signedIn(userId: string, method = "passkey", ageMs = 0) {
		const sid = `session-${(sessionCount += 1)}`;
		const created = new Date(Date.now() - ageMs).toISOString();
		await db
			.insertInto("_emdash_user_sessions")
			.values({
				id: sid,
				user_id: userId,
				method,
				second_factor: method === "passkey" ? 1 : 0,
				ip: null,
				user_agent: null,
				created_at: created,
				last_seen_at: created,
				expires_at: inDays(30),
				revoked_at: null,
			})
			.execute();
		return { get: vi.fn(async () => ({ id: userId, sid })) };
	}

	let session: Awaited<ReturnType<typeof signedIn>> | undefined;

	beforeEach(async () => {
		session = await signedIn("admin-1");
	});

	function post(body: unknown, locals: Record<string, unknown>) {
		const request = new Request("http://localhost/_emdash/api/x", {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-Real-IP": CLIENT_IP },
			body: JSON.stringify(body),
		});
		return { request, url: new URL(request.url), params: {}, locals, session } as never;
	}

	function remove(id: string, locals: Record<string, unknown>) {
		const request = new Request(`http://localhost/_emdash/api/x/${id}`, {
			method: "DELETE",
			headers: { "X-Real-IP": CLIENT_IP },
		});
		return { request, url: new URL(request.url), params: { id }, locals, session } as never;
	}

	const adminHost = (userId: string, role: number, extra: Record<string, unknown> = {}) => ({
		user: { id: userId, role },
		emdash: { db },
		emdashMultiSite: {
			router: { controlAccounts: db, controlPlane: db },
			config: { multiSite: {}, ...config },
		},
		...extra,
	});

	const singleSite = (userId: string, role: number) => ({
		user: { id: userId, role },
		emdash: { db, config },
	});

	async function code(response: Response) {
		return ((await response.json()) as { error: { code: string } }).error.code;
	}

	async function auditEntries() {
		return (await new AuditRepository(db).findMany()).items;
	}

	async function createdToken(response: Response) {
		expect(response.status).toBe(201);
		return ((await response.json()) as { data: { token: string; info: { id: string } } }).data;
	}

	/** The organization the access routes act on, `org-1`. */
	async function createOrg() {
		const controlPlane = db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		await controlPlane
			.insertInto("_emdash_orgs")
			.values({ id: "org-1", slug: "svasa", name: "Svasa" })
			.execute();
	}

	function accessRequest(method: "POST" | "DELETE", locals: Record<string, unknown>) {
		const request = new Request("http://localhost/_emdash/api/multisite/orgs/org-1/access", {
			method,
			headers: { "Content-Type": "application/json", "X-Real-IP": CLIENT_IP },
			body: JSON.stringify({ object: "site:site-1", relation: "admin", subject: "user:u2" }),
		});
		return {
			request,
			url: new URL(request.url),
			params: { orgId: "org-1" },
			locals,
			session,
		} as never;
	}

	async function accessRefusals() {
		const rows = await db
			.selectFrom("audit_logs")
			.select(["action", "status", "details"])
			.where("action", "like", "fga_%")
			.orderBy("timestamp")
			.execute();
		return rows.map((row) => ({
			action: row.action,
			status: row.status,
			reason: (JSON.parse(String(row.details)) as { reason?: string }).reason,
		}));
	}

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

	it("needs a sign-in from the last few minutes", async () => {
		const locals = adminHost("admin-1", Role.ADMIN);
		const refused = async () => {
			const response = await createDeploymentToken(post(body(inDays(30)), locals));
			expect(response.status).toBe(403);
			expect(await code(response)).toBe("REAUTHENTICATION_REQUIRED");
		};

		session = undefined;
		await refused();
		for (const method of ["handoff", "external", "legacy"]) {
			session = await signedIn("admin-1", method);
			await refused();
		}
		for (const method of ["passkey", "oauth", "magic_link"]) {
			session = await signedIn("admin-1", method, FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
			await refused();
		}
		const editorSession = await signedIn("editor-1", "passkey");
		session = await signedIn("admin-1", "legacy");
		session.get.mockResolvedValue({ id: "admin-1", sid: (await editorSession.get())!.sid });
		await refused();
		expect(await auditEntries()).toEqual([]);
	});

	it("needs a fresh sign-in, or a multisite:access token, to grant or revoke resource access", async () => {
		await createOrg();
		const access = (method: "POST" | "DELETE", locals: Record<string, unknown>) => {
			const request = new Request("http://localhost/_emdash/api/multisite/orgs/org-1/access", {
				method,
				headers: { "Content-Type": "application/json", "X-Real-IP": CLIENT_IP },
				body: JSON.stringify({ object: "site:site-1", relation: "admin", subject: "user:u2" }),
			});
			return {
				request,
				url: new URL(request.url),
				params: { orgId: "org-1" },
				locals,
				session,
			} as never;
		};
		const outcomeOf = async (response: Response) =>
			response.status < 400 ? String(response.status) : await code(response);
		for (const route of [grantAccess, revokeAccess]) {
			const method = route === grantAccess ? "POST" : "DELETE";
			session = await signedIn("admin-1", "passkey", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
			expect(await outcomeOf(await route(access(method, adminHost("admin-1", Role.ADMIN))))).toBe(
				"REAUTHENTICATION_REQUIRED",
			);
			session = await signedIn("admin-1", "passkey", 60_000);
			expect(
				await outcomeOf(await route(access(method, adminHost("admin-1", Role.ADMIN)))),
			).not.toBe("REAUTHENTICATION_REQUIRED");
			const peopleToken = adminHost("admin-1", Role.ADMIN, {
				tokenScopes: ["multisite:people"],
				tokenId: "token-1",
			});
			expect((await route(access(method, peopleToken))).status).toBe(403);
			const accessToken = adminHost("admin-1", Role.ADMIN, {
				tokenScopes: ["multisite:access"],
				tokenId: "token-1",
			});
			expect(await outcomeOf(await route(access(method, accessToken)))).not.toMatch(
				/REAUTHENTICATION_REQUIRED|INSUFFICIENT_SCOPE|FORBIDDEN/,
			);
		}
	});

	it("doesn't let an admin token stand in for multisite:access, and audits the refusal", async () => {
		await createOrg();
		const access = (method: "POST" | "DELETE", locals: Record<string, unknown>) => {
			const request = new Request("http://localhost/_emdash/api/multisite/orgs/org-1/access", {
				method,
				headers: { "Content-Type": "application/json", "X-Real-IP": CLIENT_IP },
				body: JSON.stringify({ object: "site:site-1", relation: "admin", subject: "user:u2" }),
			});
			return {
				request,
				url: new URL(request.url),
				params: { orgId: "org-1" },
				locals,
				session,
			} as never;
		};
		session = await signedIn("admin-1", "passkey", 60_000);
		for (const route of [grantAccess, revokeAccess]) {
			const method = route === grantAccess ? "POST" : "DELETE";
			const adminToken = adminHost("admin-1", Role.ADMIN, {
				tokenScopes: ["admin"],
				tokenId: "token-1",
			});
			const response = await route(access(method, adminToken));
			expect(response.status).toBe(403);
			expect(await code(response)).toBe("INSUFFICIENT_SCOPE");
		}
		const refused = await db
			.selectFrom("audit_logs")
			.select(["action", "status", "details"])
			.where("action", "like", "fga_%")
			.orderBy("timestamp")
			.execute();
		expect(refused.map((row) => [row.action, row.status])).toEqual([
			["fga_tuple_write", "failure"],
			["fga_tuple_delete", "failure"],
		]);
		expect(String(refused[0]?.details)).toContain("INSUFFICIENT_SCOPE");
	});

	it("audits a grant refused for a stale session", async () => {
		await createOrg();
		session = await signedIn("admin-1", "passkey", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
		const request = new Request("http://localhost/_emdash/api/multisite/orgs/org-1/access", {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-Real-IP": CLIENT_IP },
			body: JSON.stringify({ object: "site:site-1", relation: "admin", subject: "user:u2" }),
		});
		const response = await grantAccess({
			request,
			url: new URL(request.url),
			params: { orgId: "org-1" },
			locals: adminHost("admin-1", Role.ADMIN),
			session,
		} as never);
		expect(await code(response)).toBe("REAUTHENTICATION_REQUIRED");
		const rows = await db
			.selectFrom("audit_logs")
			.select(["action", "status"])
			.where("action", "like", "fga_%")
			.execute();
		expect(rows).toEqual([{ action: "fga_tuple_write", status: "failure" }]);
	});

	it("checks the organization permission before the sign-in's age", async () => {
		await createOrg();
		session = await signedIn("editor-1", "passkey", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
		for (const [route, method] of [
			[grantAccess, "POST"],
			[revokeAccess, "DELETE"],
		] as const) {
			const response = await route(accessRequest(method, adminHost("editor-1", Role.EDITOR)));
			expect(response.status).toBe(404);
		}
		const reasons = (await accessRefusals()).map((row) => row.reason);
		expect(reasons).not.toContain("REAUTHENTICATION_REQUIRED");
	});

	it("audits a token without the multisite:access scope", async () => {
		await createOrg();
		const peopleToken = adminHost("admin-1", Role.ADMIN, {
			tokenScopes: ["multisite:people"],
			tokenId: "token-1",
		});
		for (const [route, method] of [
			[grantAccess, "POST"],
			[revokeAccess, "DELETE"],
		] as const) {
			const response = await route(accessRequest(method, peopleToken));
			expect(response.status).toBe(403);
			expect(await code(response)).toBe("INSUFFICIENT_SCOPE");
		}
		expect(await accessRefusals()).toEqual([
			{ action: "fga_tuple_write", status: "failure", reason: "INSUFFICIENT_SCOPE" },
			{ action: "fga_tuple_delete", status: "failure", reason: "INSUFFICIENT_SCOPE" },
		]);
	});

	it.each(["passkey", "oauth", "magic_link"])("accepts a fresh sign-in with %s", async (method) => {
		session = await signedIn("admin-1", method, 60_000);
		const locals = adminHost("admin-1", Role.ADMIN);
		await createdToken(await createDeploymentToken(post(body(inDays(30)), locals)));
	});

	it("audits creating and revoking one, with who, the IP, scopes and expiry", async () => {
		const expiresAt = inDays(30);
		const locals = adminHost("admin-1", Role.ADMIN);
		const { token, info } = await createdToken(
			await createDeploymentToken(post(body(expiresAt), locals)),
		);
		expect((await revokeDeploymentToken(remove(info.id, locals))).status).toBe(200);

		const entries = await auditEntries();
		const expected = {
			actorId: "admin-1",
			actorIp: CLIENT_IP,
			actorTokenId: null,
			resourceType: "api_token",
			resourceId: info.id,
			details: { name: "mgneb desktop", scopes: IT_SCOPES, expiresAt },
		};
		expect(entries.find((entry) => entry.action === "api_token_create")).toMatchObject(expected);
		expect(entries.find((entry) => entry.action === "api_token_revoke")).toMatchObject(expected);
		const stored = JSON.stringify(entries);
		expect(stored).not.toContain(token);
		expect(stored).not.toContain(token.slice("ec_pat_".length));
	});

	it("refuses names with control characters", async () => {
		const locals = adminHost("admin-1", Role.ADMIN);
		const named = { ...body(inDays(30)), name: "mgneb\ndesktop" };
		expect((await createDeploymentToken(post(named, locals))).status).toBe(400);
		expect((await createSiteToken(post(named, singleSite("admin-1", Role.ADMIN)))).status).toBe(
			400,
		);
	});

	it("on a single site, needs a fresh sign-in and audits creating and revoking", async () => {
		const admin = singleSite("admin-1", Role.ADMIN);
		session = await signedIn("admin-1", "oauth", FRESH_SIGN_IN_MAX_AGE_MS + 60_000);
		const refused = await createSiteToken(post(body(inDays(30)), admin));
		expect(await code(refused)).toBe("REAUTHENTICATION_REQUIRED");

		session = await signedIn("admin-1", "oauth");
		const { info } = await createdToken(await createSiteToken(post(body(inDays(30)), admin)));
		expect((await revokeSiteToken(remove(info.id, admin))).status).toBe(200);
		expect(
			(await auditEntries())
				.map((entry) => [entry.action, entry.resourceId, entry.actorIp])
				.toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
		).toEqual([
			["api_token_create", info.id, CLIENT_IP],
			["api_token_revoke", info.id, CLIENT_IP],
		]);
	});

	it("on a single site, leaves other tokens out of the step-up and the audit", async () => {
		session = undefined;
		const admin = singleSite("admin-1", Role.ADMIN);
		const content = { name: "Deploy", scopes: ["content:read"] };
		const { info } = await createdToken(await createSiteToken(post(content, admin)));
		expect((await revokeSiteToken(remove(info.id, admin))).status).toBe(200);
		expect(await auditEntries()).toEqual([]);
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
