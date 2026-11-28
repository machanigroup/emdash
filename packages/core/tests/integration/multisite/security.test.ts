import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
	handleAddMember,
	handleCancelInvite,
	handleCreateOrg,
	handleCreateSite,
	handleEndPersonSessions,
	handleGetOrg,
	handleListPeople,
	handleRemoveMember,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import {
	checkUserSession,
	createUserSession,
	sessionPolicy,
} from "../../../src/auth/user-sessions.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import * as inviteExpiry from "../../../src/multisite/migrations/004_invite_expiry.js";
import {
	acceptOrgInvites,
	hasPendingOrgInvite,
	inviteToOrg,
	ORG_INVITE_TTL_MS,
} from "../../../src/multisite/repository.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

const admin: MultiSiteActor = { id: "user-admin", role: Role.ADMIN };
const priya: MultiSiteActor = { id: "user-priya", role: Role.SUBSCRIBER };
const ravi: MultiSiteActor = { id: "user-ravi", role: Role.SUBSCRIBER };
const policy = sessionPolicy({});

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describeEachDialect("multi-site invitations, people, and sessions", (dialect) => {
	let db: DialectTestContext;
	let siteDb: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let otherOrgId: string;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, role] of [
			[admin.id, "admin@example.com", Role.ADMIN],
			[priya.id, "priya@example.com", Role.SUBSCRIBER],
			[ravi.id, "ravi@example.com", Role.SUBSCRIBER],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name: id, role, email_verified: 1 })
				.execute();
		}
		siteDb = await setupForDialect(dialect);
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { "brand-a": { url: "a" } },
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
			siteDatabase: async () => siteDb.db,
			invalidateHosts: () => {},
			actorIp: "203.0.113.7",
		};
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "acme", name: "Acme" })).id;
		otherOrgId = ok(await handleCreateOrg(ctx, admin, { slug: "globex", name: "Globex" })).id;
		ok(await handleAddMember(ctx, admin, orgId, { email: "priya@example.com", role: Role.ADMIN }));
		ok(await handleAddMember(ctx, admin, orgId, { email: "ravi@example.com", role: Role.EDITOR }));
		ok(
			await handleAddMember(ctx, admin, otherOrgId, {
				email: "ravi@example.com",
				role: Role.AUTHOR,
			}),
		);
		ok(
			await handleCreateSite(ctx, admin, orgId, {
				slug: "brand-a",
				name: "Brand A",
				databaseRef: "brand-a",
				hostnames: ["a.example"],
			}),
		);
	});

	afterEach(async () => {
		await teardownForDialect(db);
		await teardownForDialect(siteDb);
	});

	const auditActions = async () =>
		(await db.db.selectFrom("audit_logs").select(["action", "actor_id", "actor_ip"]).execute()).map(
			(row) => row.action,
		);

	it("expires invitations after a week, and inviting again renews them", async () => {
		const start = Date.parse("2026-03-01T00:00:00.000Z");
		await inviteToOrg(controlPlane, {
			orgId,
			email: "new@example.com",
			role: Role.AUTHOR,
			invitedBy: admin.id,
			now: start,
		});
		const later = start + ORG_INVITE_TTL_MS + 1000;
		expect(await hasPendingOrgInvite(controlPlane, "new@example.com", start + 1000)).toBe(true);
		expect(await hasPendingOrgInvite(controlPlane, "new@example.com", later)).toBe(false);
		expect(
			await acceptOrgInvites(controlPlane, "user-new", "new@example.com", { now: later }),
		).toBe(0);

		await inviteToOrg(controlPlane, {
			orgId,
			email: "new@example.com",
			role: Role.AUTHOR,
			invitedBy: admin.id,
			now: later,
		});
		const accepted: string[] = [];
		expect(
			await acceptOrgInvites(controlPlane, "user-new", "new@example.com", {
				now: later + 1000,
				onAccepted: async (invites) => {
					accepted.push(...invites.map((invite) => invite.orgId));
				},
			}),
		).toBe(1);
		expect(accepted).toEqual([orgId]);
	});

	it("treats an invitation written without an expiry as lasting a week from when it was made", async () => {
		const old = new Date(Date.now() - ORG_INVITE_TTL_MS - 60_000).toISOString();
		await controlPlane
			.insertInto("_emdash_org_invites")
			.values({
				org_id: orgId,
				email: "old@example.com",
				role: 30,
				invited_by: null,
				created_at: old,
				expires_at: null,
			})
			.execute();
		expect(await hasPendingOrgInvite(controlPlane, "old@example.com")).toBe(false);
		const org = ok(await handleGetOrg(ctx, admin, orgId));
		expect(org.invites.find((invite) => invite.email === "old@example.com")).toMatchObject({
			expired: true,
		});
	});

	it("gives invitations from before expiry a week, and can run again", async () => {
		await controlPlane
			.insertInto("_emdash_org_invites")
			.values({
				org_id: orgId,
				email: "early@example.com",
				role: 30,
				invited_by: null,
				created_at: "2020-01-01T00:00:00.000Z",
				expires_at: null,
			})
			.execute();
		await inviteExpiry.up(controlPlane);
		await inviteExpiry.up(controlPlane);
		expect(await hasPendingOrgInvite(controlPlane, "early@example.com")).toBe(true);
	});

	it("records invitations, revocations, and removals in the audit log", async () => {
		ok(await handleAddMember(ctx, priya, orgId, { email: "guest@example.com", role: Role.AUTHOR }));
		ok(await handleCancelInvite(ctx, priya, orgId, "guest@example.com"));
		ok(await handleRemoveMember(ctx, priya, orgId, ravi.id));
		const actions = await auditActions();
		expect(actions).toEqual(
			expect.arrayContaining(["org_invite_create", "org_invite_revoke", "org_member_remove"]),
		);
		const rows = await db.db
			.selectFrom("audit_logs")
			.select(["actor_id", "actor_ip"])
			.where("action", "=", "org_invite_revoke")
			.execute();
		expect(rows).toEqual([{ actor_id: priya.id, actor_ip: "203.0.113.7" }]);
	});

	it("ends a removed member's sessions on the organization's sites", async () => {
		const siteSession = await createUserSession(siteDb.db, {
			userId: ravi.id,
			method: "handoff",
			policy,
		});
		const removed = ok(await handleRemoveMember(ctx, admin, orgId, ravi.id));
		expect(removed.endedSessions).toBe(1);
		expect(await checkUserSession(siteDb.db, siteSession!, ravi.id, policy)).toMatchObject({
			status: "invalid",
			reason: "revoked",
		});
	});

	it("lists everyone for a deployment Admin, and only administered organizations for an organization Admin", async () => {
		await createUserSession(db.db, { userId: ravi.id, method: "oauth", policy });
		const all = ok(await handleListPeople(ctx, admin, { idleTimeoutMs: policy.idleTimeoutMs }));
		expect(all.canManageSessions).toBe(true);
		expect(all.items.map((person) => person.email)).toEqual([
			"admin@example.com",
			"priya@example.com",
			"ravi@example.com",
		]);
		const raviRow = all.items.find((person) => person.userId === ravi.id)!;
		expect(raviRow.activeSessions).toBe(1);
		expect(raviRow.organizations.map((org) => [org.orgName, org.role])).toEqual([
			["Acme", Role.EDITOR],
			["Globex", Role.AUTHOR],
		]);

		const scoped = ok(await handleListPeople(ctx, priya, { idleTimeoutMs: policy.idleTimeoutMs }));
		expect(scoped.canManageSessions).toBe(false);
		expect(scoped.items.map((person) => person.email)).toEqual([
			"admin@example.com",
			"priya@example.com",
			"ravi@example.com",
		]);
		expect(
			scoped.items
				.find((person) => person.userId === ravi.id)!
				.organizations.map((org) => org.orgName),
		).toEqual(["Acme"]);

		expect(
			await handleListPeople(ctx, ravi, { idleTimeoutMs: policy.idleTimeoutMs }),
		).toMatchObject({
			success: false,
			error: { code: "FORBIDDEN" },
		});
	});

	it("pages and searches people", async () => {
		const first = ok(await handleListPeople(ctx, admin, { limit: 2, idleTimeoutMs: 1 }));
		expect(first.items).toHaveLength(2);
		const second = ok(
			await handleListPeople(ctx, admin, { limit: 2, cursor: first.nextCursor, idleTimeoutMs: 1 }),
		);
		expect(second.items.map((person) => person.email)).toEqual(["ravi@example.com"]);
		expect(second.nextCursor).toBeUndefined();
		const found = ok(await handleListPeople(ctx, admin, { search: "PRI", idleTimeoutMs: 1 }));
		expect(found.items.map((person) => person.email)).toEqual(["priya@example.com"]);
		const literal = ok(await handleListPeople(ctx, admin, { search: "%", idleTimeoutMs: 1 }));
		expect(literal.items).toEqual([]);
	});

	it("lets only deployment Admins sign a person out everywhere", async () => {
		const adminHost = await createUserSession(db.db, { userId: ravi.id, method: "oauth", policy });
		const onSite = await createUserSession(siteDb.db, {
			userId: ravi.id,
			method: "handoff",
			policy,
		});
		expect(await handleEndPersonSessions(ctx, priya, ravi.id)).toMatchObject({
			success: false,
			error: { code: "FORBIDDEN" },
		});
		expect(ok(await handleEndPersonSessions(ctx, admin, ravi.id)).revoked).toBe(2);
		expect(await checkUserSession(db.db, adminHost!, ravi.id, policy)).toMatchObject({
			status: "invalid",
		});
		expect(await checkUserSession(siteDb.db, onSite!, ravi.id, policy)).toMatchObject({
			status: "invalid",
		});
	});
});
