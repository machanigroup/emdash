import { computeS256Challenge, Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { handleTokenRefresh } from "../../../src/api/handlers/device-flow.js";
import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	handleRemoveMember,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import {
	handleAuthorizationApproval,
	handleAuthorizationCodeExchange,
	type SiteRoleResolver,
} from "../../../src/api/handlers/oauth-authorization.js";
import {
	handleListOAuthConnections,
	handleRevokeOAuthConnection,
} from "../../../src/api/handlers/oauth-connections.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { oauthSiteRole, resolveControlPlaneGrant } from "../../../src/multisite/oauth.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

const admin: MultiSiteActor = { id: "user-admin", role: Role.ADMIN };
const ravi: MultiSiteActor = { id: "user-ravi", role: Role.SUBSCRIBER };
const priya: MultiSiteActor = { id: "user-priya", role: Role.SUBSCRIBER };

const CLIENT_ID = "https://claude.example/client";
const REDIRECT_URI = "https://claude.example/callback";
const VERIFIER = "a".repeat(43);

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describeEachDialect("MCP OAuth on the shared admin host", (dialect) => {
	let db: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let siteId: string;
	let siteRoles: SiteRoleResolver;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email] of [
			[admin.id, "admin@example.com"],
			[ravi.id, "ravi@example.com"],
			[priya.id, "priya@example.com"],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name: id, role: id === admin.id ? Role.ADMIN : 10, email_verified: 1 })
				.execute();
		}
		await db.db
			.insertInto("_emdash_oauth_clients")
			.values({
				id: CLIENT_ID,
				name: "Claude",
				redirect_uris: JSON.stringify([REDIRECT_URI]),
				scopes: null,
			})
			.execute();
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { svasa: { url: "svasa" } },
			adminUrl: "https://admin.example.com",
		};
		ctx = {
			controlPlane,
			accounts: db.db,
			config: multiSite,
			deployment: {
				database: { entrypoint: "test", type: "sqlite", config: { url: "default" } },
				multiSite,
			},
			siteDatabase: async () => null,
			invalidateHosts: () => {},
		};
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "svasa", name: "Svasa" })).id;
		siteId = ok(
			await handleCreateSite(ctx, admin, orgId, {
				slug: "svasa-life",
				name: "Svasa Life",
				databaseRef: "svasa",
				hostnames: ["svasa.example"],
			}),
		).id;
		ok(await handleAddMember(ctx, admin, orgId, { email: "ravi@example.com", role: Role.EDITOR }));
		siteRoles = (userId, id) => oauthSiteRole(controlPlane, db.db, userId, id);
	});

	afterEach(async () => {
		await teardownForDialect(db);
	});

	async function approve(userId: string, scope: string, site?: string) {
		const role = site ? await siteRoles(userId, site) : Role.SUBSCRIBER;
		if (role === null) throw new Error("no role on the site");
		const { redirect_url } = ok(
			await handleAuthorizationApproval(
				db.db,
				userId,
				role,
				{
					response_type: "code",
					client_id: CLIENT_ID,
					redirect_uri: REDIRECT_URI,
					scope,
					code_challenge: computeS256Challenge(VERIFIER),
					code_challenge_method: "S256",
				},
				{ siteId: site },
			),
		);
		return new URL(redirect_url).searchParams.get("code")!;
	}

	function exchange(code: string, resolver: SiteRoleResolver | null = siteRoles) {
		return handleAuthorizationCodeExchange(
			db.db,
			{
				grant_type: "authorization_code",
				code,
				redirect_uri: REDIRECT_URI,
				client_id: CLIENT_ID,
				code_verifier: VERIFIER,
			},
			resolver ?? undefined,
		);
	}

	it("binds the token to the chosen site and clamps it to the person's role there", async () => {
		const code = await approve(ravi.id, "content:read content:write schema:write", siteId);
		const tokens = ok(await exchange(code));

		expect(tokens.scope.split(" ").toSorted()).toEqual(["content:read", "content:write"]);
		const grant = await resolveControlPlaneGrant(db.db, tokens.access_token);
		expect(grant).toMatchObject({ userId: ravi.id, siteId });
	});

	it("refuses a site-bound code where site roles can't be checked", async () => {
		const code = await approve(ravi.id, "content:read", siteId);
		const result = await exchange(code, null);
		expect(result.success).toBe(false);
	});

	it("leaves tokens approved without a site unbound", async () => {
		const tokens = ok(await exchange(await approve(ravi.id, "content:read")));
		expect((await resolveControlPlaneGrant(db.db, tokens.access_token))?.siteId).toBeNull();
	});

	it("refreshes while the person keeps access and revokes the connection once they lose it", async () => {
		const tokens = ok(await exchange(await approve(ravi.id, "content:write", siteId)));
		const refreshed = ok(
			await handleTokenRefresh(
				db.db,
				{ grant_type: "refresh_token", refresh_token: tokens.refresh_token },
				siteRoles,
			),
		);
		expect((await resolveControlPlaneGrant(db.db, refreshed.access_token))?.siteId).toBe(siteId);

		ok(await handleRemoveMember(ctx, admin, orgId, ravi.id));
		const denied = await handleTokenRefresh(
			db.db,
			{ grant_type: "refresh_token", refresh_token: tokens.refresh_token },
			siteRoles,
		);

		expect(denied.success).toBe(false);
		expect(await resolveControlPlaneGrant(db.db, refreshed.access_token)).toBeNull();
		expect(ok(await handleListOAuthConnections(ctx, ravi)).items).toEqual([]);
	});

	it("lists a person's connections with their site and lets only them revoke one", async () => {
		const tokens = ok(await exchange(await approve(ravi.id, "content:read", siteId)));

		const { items } = ok(await handleListOAuthConnections(ctx, ravi));
		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			clientId: CLIENT_ID,
			clientName: "Claude",
			site: { id: siteId, name: "Svasa Life" },
			scopes: ["content:read"],
		});
		expect(ok(await handleListOAuthConnections(ctx, priya)).items).toEqual([]);

		const other = await handleRevokeOAuthConnection(ctx, priya, items[0]!.id);
		expect(other.success).toBe(false);
		expect(await resolveControlPlaneGrant(db.db, tokens.access_token)).not.toBeNull();

		ok(await handleRevokeOAuthConnection(ctx, ravi, items[0]!.id));
		expect(await resolveControlPlaneGrant(db.db, tokens.access_token)).toBeNull();
		expect(ok(await handleListOAuthConnections(ctx, ravi)).items).toEqual([]);
	});

	it("gives deployment Admins a role only on active sites", async () => {
		expect(await siteRoles(admin.id, siteId)).toBe(Role.ADMIN);
		await controlPlane
			.updateTable("_emdash_sites")
			.set({ status: "disabled" })
			.where("id", "=", siteId)
			.execute();
		expect(await siteRoles(admin.id, siteId)).toBeNull();
		expect(await siteRoles(ravi.id, siteId)).toBeNull();
	});
});
