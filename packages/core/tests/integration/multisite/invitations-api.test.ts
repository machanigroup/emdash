import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	handleGetInvitation,
	handleListInvitations,
	handleResendInvitation,
	handleRevokeInvitation,
	handleUpsertInvitation,
	type InvitationInput,
} from "../../../src/api/handlers/invitations.js";
import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import {
	INVITATION_API_LIMITS,
	invitationRateLimit,
	withIdempotency,
} from "../../../src/api/invitations-route.js";
import { invitationBody } from "../../../src/api/schemas/multisite.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { acceptOrgInvites } from "../../../src/multisite/repository.js";
import { resolveEffectiveRole } from "../../../src/multisite/roles.js";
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

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describeEachDialect("invitation API", (dialect) => {
	let db: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let cp: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let siteA: string;
	let siteB: string;
	const inviteAccount = vi.fn(async (email: string) => `https://admin.example.com/invite/${email}`);

	const summaries = async () =>
		(
			await db.db
				.selectFrom("audit_logs")
				.select("action")
				.where("action", "like", "invitation_%")
				.execute()
		).map((row) => row.action);

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		cp = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(cp);
		for (const [id, email] of [
			[admin.id, "admin@example.com"],
			[priya.id, "priya@example.com"],
			[ravi.id, "ravi@example.com"],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name: id, role: 10, email_verified: 1 })
				.execute();
		}
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { "brand-a": { url: "a" } },
			adminUrl: "https://admin.example.com",
			signInDomains: ["example.com"],
			resourceAccess: true,
		};
		inviteAccount.mockClear();
		ctx = {
			controlPlane: cp,
			accounts: db.db,
			config: multiSite,
			deployment: {
				database: { entrypoint: "test", type: "sqlite", config: { url: "default" } },
				multiSite,
			},
			siteDatabase: async () => null,
			invalidateHosts: () => {},
			inviteAccount,
		};
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "acme", name: "Acme" })).id;
		const site = async (slug: string) =>
			ok(
				await handleCreateSite(ctx, admin, orgId, {
					slug,
					name: slug,
					databaseRef: "brand-a",
					hostnames: [`${slug}.example`],
				}),
			).id;
		siteA = await site("site-a");
		siteB = await site("site-b");
		ok(await handleAddMember(ctx, admin, orgId, { email: "priya@example.com", role: Role.ADMIN }));
	});

	afterEach(async () => {
		await teardownForDialect(db);
	});

	const input = (overrides: Partial<InvitationInput> = {}): InvitationInput => ({
		orgId,
		role: "author",
		sites: [{ siteId: siteB, role: "site_admin" }],
		grants: [{ object: `collection:${siteA}/posts`, relation: "editor" }],
		notify: "never",
		source: { app: "console", workspaceUserId: "ws-1" },
		...overrides,
	});

	it("creates a pending invitation with site roles and extra access, then repeats safely", async () => {
		const first = ok(await handleUpsertInvitation(ctx, admin, "Kavya.Iyer@Example.com ", input()));
		expect(first.created).toBe(true);
		expect(first.invitation).toMatchObject({
			email: "kavya.iyer@example.com",
			orgId,
			state: "pending",
			userId: null,
			role: "author",
			emdashRole: Role.AUTHOR,
			sites: [{ siteId: siteB, role: "site_admin" }],
			grants: [{ object: `collection:${siteA}/posts`, relation: "editor" }],
			emailDelivery: "not_sent",
			inviteUrl: "https://admin.example.com/invite/kavya.iyer@example.com",
		});
		expect(await summaries()).toEqual(["invitation_upsert"]);

		const again = ok(await handleUpsertInvitation(ctx, admin, "kavya.iyer@example.com", input()));
		expect(again.created).toBe(false);
		expect(again.invitation.changed).toEqual({
			role: false,
			sites: false,
			grants: false,
			teams: false,
		});
		expect(again.invitation.inviteUrl).toBeUndefined();
		expect(again.invitation.etag).toBe(first.invitation.etag);
		expect(await summaries()).toEqual(["invitation_upsert"]);

		await acceptOrgInvites(cp, "user-kavya", "kavya.iyer@example.com");
		expect(await resolveEffectiveRole(cp, siteA, "user-kavya")).toBe(Role.AUTHOR);
		expect(await resolveEffectiveRole(cp, siteB, "user-kavya")).toBe(Role.ADMIN);
	});

	it("changes a pending invitation and refuses a stale If-Match", async () => {
		const first = ok(await handleUpsertInvitation(ctx, admin, "k@example.com", input()));
		const changed = ok(
			await handleUpsertInvitation(
				ctx,
				admin,
				"k@example.com",
				input({ role: "editor", sites: [] }),
				{ ifMatch: first.invitation.etag },
			),
		);
		expect(changed.invitation).toMatchObject({ role: "editor", sites: [] });
		expect(changed.invitation.changed).toMatchObject({ role: true, sites: true, grants: false });
		expect(
			await handleUpsertInvitation(ctx, admin, "k@example.com", input(), {
				ifMatch: first.invitation.etag,
			}),
		).toMatchObject({ success: false, error: { code: "ETAG_MISMATCH" }, status: 409 });
	});

	it("merges or replaces extra access", async () => {
		ok(await handleUpsertInvitation(ctx, admin, "k@example.com", input()));
		const extra = { object: `collection:${siteB}/pages`, relation: "viewer" };
		const merged = ok(
			await handleUpsertInvitation(ctx, admin, "k@example.com", input({ grants: [extra] })),
		);
		expect(merged.invitation.grants).toHaveLength(2);
		const replaced = ok(
			await handleUpsertInvitation(
				ctx,
				admin,
				"k@example.com",
				input({ grants: [extra], grantsMode: "replace" }),
			),
		);
		expect(replaced.invitation.grants).toEqual([extra]);
	});

	it("updates an existing member through the member handlers and keeps the last-admin guard", async () => {
		const member = ok(
			await handleUpsertInvitation(
				ctx,
				admin,
				"ravi@example.com",
				input({ role: "editor", grants: [] }),
			),
		);
		expect(member.invitation).toMatchObject({ state: "member", userId: ravi.id, role: "editor" });
		expect(await resolveEffectiveRole(cp, siteB, ravi.id)).toBe(Role.ADMIN);

		const demote = input({ role: "viewer", sites: [], grants: [] });
		ok(await handleUpsertInvitation(ctx, admin, "admin@example.com", demote));
		expect(await handleUpsertInvitation(ctx, admin, "priya@example.com", demote)).toMatchObject({
			success: false,
			error: { code: "LAST_ORG_ADMIN" },
		});
	});

	it("refuses what it can never give", async () => {
		expect(invitationBody.safeParse({ orgId, role: "group_admin" }).success).toBe(false);
		expect(
			await handleUpsertInvitation(ctx, admin, "k@example.com", input({ role: "site_admin" })),
		).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
		expect(
			await handleUpsertInvitation(
				ctx,
				admin,
				"k@example.com",
				input({ sites: [{ siteId: siteA, role: "company_admin" }] }),
			),
		).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
		expect(await handleUpsertInvitation(ctx, admin, "someone@gmail.com", input())).toMatchObject({
			success: false,
			error: { code: "DOMAIN_NOT_ALLOWED" },
			status: 422,
		});
		expect(
			await handleUpsertInvitation(
				ctx,
				admin,
				"k@example.com",
				input({ sites: [{ siteId: "not-a-site", role: "editor" }] }),
			),
		).toMatchObject({ success: false, error: { code: "SITE_NOT_IN_ORG" }, status: 404 });
		expect(await handleUpsertInvitation(ctx, ravi, "k@example.com", input())).toMatchObject({
			success: false,
		});
	});

	it("refuses grants while resource access is off", async () => {
		ctx.deployment.multiSite = { ...ctx.config, resourceAccess: false };
		expect(await handleUpsertInvitation(ctx, admin, "k@example.com", input())).toMatchObject({
			success: false,
			error: { code: "RESOURCE_ACCESS_OFF" },
			status: 422,
		});
	});

	it("lists, reads, resends and revokes", async () => {
		ok(await handleUpsertInvitation(ctx, admin, "b@example.com", input()));
		ok(await handleUpsertInvitation(ctx, admin, "a@example.com", input()));
		const pending = ok(await handleListInvitations(ctx, admin, { limit: 1 }));
		expect(pending.items.map((item) => item.email)).toEqual(["a@example.com"]);
		const next = ok(
			await handleListInvitations(ctx, admin, { limit: 1, cursor: pending.nextCursor }),
		);
		expect(next.items.map((item) => item.email)).toEqual(["b@example.com"]);
		expect(
			ok(await handleListInvitations(ctx, admin, { state: "member" })).items.map(
				(item) => item.email,
			),
		).toEqual(["admin@example.com", "priya@example.com"]);
		expect(
			ok(await handleListInvitations(ctx, admin, { state: "all", q: "B@" })).items,
		).toHaveLength(1);
		expect(ok(await handleListInvitations(ctx, ravi, {})).items).toEqual([]);

		expect(ok(await handleGetInvitation(ctx, admin, orgId, "A@example.com")).state).toBe("pending");
		expect(ok(await handleResendInvitation(ctx, admin, orgId, "a@example.com")).state).toBe(
			"pending",
		);
		expect(ok(await handleRevokeInvitation(ctx, admin, orgId, "a@example.com")).state).toBe(
			"revoked",
		);
		expect(await handleGetInvitation(ctx, admin, orgId, "a@example.com")).toMatchObject({
			success: false,
			error: { code: "NOT_FOUND" },
		});
		expect(await handleRevokeInvitation(ctx, admin, orgId, "priya@example.com")).toMatchObject({
			success: false,
			error: { code: "IS_MEMBER" },
		});
		expect(await summaries()).toEqual(
			expect.arrayContaining(["invitation_resend", "invitation_revoke"]),
		);
	});

	describe("route helpers", () => {
		it("replays an Idempotency-Key answer and refuses the key for another request", async () => {
			const run = vi.fn(async () =>
				Response.json({ success: true, data: { n: 1 } }, { status: 201 }),
			);
			const request = () =>
				new Request("https://admin.example.com/x", { headers: { "Idempotency-Key": "abc" } });
			const first = await withIdempotency(cp, request(), "token:t1", "PUT a body", run);
			const second = await withIdempotency(cp, request(), "token:t1", "PUT a body", run);
			expect(first.status).toBe(201);
			expect(second.status).toBe(201);
			expect(second.headers.get("Idempotent-Replayed")).toBe("true");
			expect(await second.json()).toEqual({ success: true, data: { n: 1 } });
			expect(run).toHaveBeenCalledTimes(1);
			const reused = await withIdempotency(cp, request(), "token:t1", "PUT another", run);
			expect(reused.status).toBe(422);
			const otherCaller = await withIdempotency(cp, request(), "token:t2", "PUT another", run);
			expect(otherCaller.status).toBe(201);
		});

		it("limits writes per caller and says when to retry", async () => {
			for (let index = 0; index < INVITATION_API_LIMITS.writesPerMinute; index++) {
				// oxlint-disable-next-line no-await-in-loop -- counting one call at a time
				expect(await invitationRateLimit(db.db, "token:t1", "write")).toBeNull();
			}
			const limited = await invitationRateLimit(db.db, "token:t1", "write");
			expect(limited?.status).toBe(429);
			expect(Number(limited?.headers.get("Retry-After"))).toBeGreaterThan(0);
			expect(await invitationRateLimit(db.db, "token:t2", "write")).toBeNull();
		});
	});
});
