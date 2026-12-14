import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { handleUpsertInvitation } from "../../../src/api/handlers/invitations.js";
import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	handleSetSiteRole,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { siteRoleBody } from "../../../src/api/schemas/multisite.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import {
	acceptOrgInvites,
	listOrgMembers,
	listSitesForUser,
	updateSite,
} from "../../../src/multisite/repository.js";
import { NO_ACCESS } from "../../../src/multisite/role-catalogue.js";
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
const asha: MultiSiteActor = { id: "user-asha", role: Role.SUBSCRIBER };

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describeEachDialect("no access on one site, and Site admins inviting", (dialect) => {
	let db: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let cp: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let siteA: string;
	let siteB: string;
	let siteC: string;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		cp = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(cp);
		for (const actor of [admin, priya, ravi, asha]) {
			await db.db
				.insertInto("users")
				.values({
					id: actor.id,
					email: `${actor.id.slice(5)}@example.com`,
					name: actor.id,
					role: 10,
					email_verified: 1,
				})
				.execute();
		}
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { "brand-a": { url: "a" } },
			adminUrl: "https://admin.example.com",
		};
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
		siteC = await site("site-c");
		ok(await handleAddMember(ctx, admin, orgId, { email: "priya@example.com", role: Role.ADMIN }));
		ok(await handleAddMember(ctx, admin, orgId, { email: "ravi@example.com", role: Role.AUTHOR }));
		ok(
			await handleAddMember(ctx, admin, orgId, {
				email: "asha@example.com",
				role: Role.SUBSCRIBER,
			}),
		);
	});

	afterEach(async () => {
		await teardownForDialect(db);
	});

	it("takes one site away and changes nothing else", async () => {
		const before = await Promise.all(
			[siteA, siteB, siteC].map((id) => resolveEffectiveRole(cp, id, ravi.id)),
		);
		expect(before).toEqual([Role.AUTHOR, Role.AUTHOR, Role.AUTHOR]);
		expect(siteRoleBody.safeParse({ role: 0 }).success).toBe(true);

		ok(await handleSetSiteRole(ctx, admin, siteB, ravi.id, NO_ACCESS));
		expect(await resolveEffectiveRole(cp, siteA, ravi.id)).toBe(Role.AUTHOR);
		expect(await resolveEffectiveRole(cp, siteB, ravi.id)).toBeNull();
		expect(await resolveEffectiveRole(cp, siteC, ravi.id)).toBe(Role.AUTHOR);
		expect((await listSitesForUser(cp, ravi.id)).map((site) => [site.slug, site.role])).toEqual([
			["site-a", Role.AUTHOR],
			["site-c", Role.AUTHOR],
		]);
		const members = await listOrgMembers(cp, orgId);
		expect(members.find((member) => member.userId === ravi.id)?.siteRoles).toEqual([
			{ siteId: siteB, role: NO_ACCESS },
		]);

		// Everyone else is as they were.
		for (const id of [siteA, siteB, siteC]) {
			expect(await resolveEffectiveRole(cp, id, priya.id)).toBe(Role.ADMIN);
			expect(await resolveEffectiveRole(cp, id, asha.id)).toBe(Role.SUBSCRIBER);
		}

		ok(await handleSetSiteRole(ctx, admin, siteB, ravi.id, null));
		expect(await resolveEffectiveRole(cp, siteB, ravi.id)).toBe(Role.AUTHOR);
	});

	it("keeps role overrides working as before", async () => {
		ok(await handleSetSiteRole(ctx, admin, siteA, ravi.id, Role.EDITOR));
		ok(await handleSetSiteRole(ctx, admin, siteC, asha.id, Role.ADMIN));
		expect(await resolveEffectiveRole(cp, siteA, ravi.id)).toBe(Role.EDITOR);
		expect(await resolveEffectiveRole(cp, siteB, ravi.id)).toBe(Role.AUTHOR);
		expect(await resolveEffectiveRole(cp, siteC, asha.id)).toBe(Role.ADMIN);
		await updateSite(cp, siteA, { status: "disabled" });
		expect(await resolveEffectiveRole(cp, siteA, ravi.id)).toBeNull();
	});

	it("never takes a site from a Company admin", async () => {
		expect(await handleSetSiteRole(ctx, admin, siteB, priya.id, NO_ACCESS)).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR" },
		});
		expect(await resolveEffectiveRole(cp, siteB, priya.id)).toBe(Role.ADMIN);
	});

	it("lets a Site admin invite to their own site only", async () => {
		ok(await handleSetSiteRole(ctx, admin, siteA, ravi.id, Role.ADMIN));

		const invited = ok(
			await handleUpsertInvitation(ctx, ravi, "kavya@example.com", {
				orgId,
				role: "author",
				sites: [{ siteId: siteA, role: "editor" }],
				notify: "never",
			}),
		);
		expect(invited.invitation.sites).toEqual(
			expect.arrayContaining([
				{ siteId: siteA, role: "editor" },
				{ siteId: siteB, role: "no_access" },
				{ siteId: siteC, role: "no_access" },
			]),
		);
		await acceptOrgInvites(cp, "user-kavya", "kavya@example.com");
		expect(await resolveEffectiveRole(cp, siteA, "user-kavya")).toBe(Role.EDITOR);
		expect(await resolveEffectiveRole(cp, siteB, "user-kavya")).toBeNull();
		expect(await resolveEffectiveRole(cp, siteC, "user-kavya")).toBeNull();

		const summary = await db.db
			.selectFrom("audit_logs")
			.select("details")
			.where("action", "=", "invitation_upsert")
			.executeTakeFirstOrThrow();
		expect(JSON.parse(String(summary.details))).toMatchObject({ asSiteAdminOf: [siteA] });
	});

	it("gives someone a Site admin invited no access to sites added later", async () => {
		ok(await handleSetSiteRole(ctx, admin, siteA, ravi.id, Role.ADMIN));
		const base = { orgId, role: "author" as const, notify: "never" as const };
		ok(
			await handleUpsertInvitation(ctx, ravi, "kavya@example.com", {
				...base,
				sites: [{ siteId: siteA, role: null }],
			}),
		);
		ok(await handleUpsertInvitation(ctx, admin, "omar@example.com", base));
		ok(await handleUpsertInvitation(ctx, ravi, "lena@example.com", base));

		const addSite = async (slug: string) =>
			ok(
				await handleCreateSite(ctx, admin, orgId, {
					slug,
					name: slug,
					databaseRef: "brand-a",
					hostnames: [`${slug}.example`],
				}),
			).id;
		// Added while the invitations are pending, and after they're accepted.
		const siteD = await addSite("site-d");
		await acceptOrgInvites(cp, "user-kavya", "kavya@example.com");
		await acceptOrgInvites(cp, "user-omar", "omar@example.com");
		const siteE = await addSite("site-e");

		for (const site of [siteD, siteE]) {
			expect(await resolveEffectiveRole(cp, site, "user-kavya")).toBeNull();
			expect(await resolveEffectiveRole(cp, site, "user-omar")).toBe(Role.AUTHOR);
			expect(await resolveEffectiveRole(cp, site, ravi.id)).toBe(Role.AUTHOR);
			expect(await resolveEffectiveRole(cp, site, priya.id)).toBe(Role.ADMIN);
		}
		expect(await resolveEffectiveRole(cp, siteA, "user-kavya")).toBe(Role.AUTHOR);

		// A company-level change to a pending invitation lifts the limit.
		ok(await handleUpsertInvitation(ctx, admin, "lena@example.com", base));
		await acceptOrgInvites(cp, "user-lena", "lena@example.com");
		const siteF = await addSite("site-f");
		expect(await resolveEffectiveRole(cp, siteF, "user-lena")).toBe(Role.AUTHOR);
		expect(await resolveEffectiveRole(cp, siteF, "user-kavya")).toBeNull();
	});

	it("refuses a Site admin anything outside their sites", async () => {
		ok(await handleSetSiteRole(ctx, admin, siteA, ravi.id, Role.ADMIN));
		const base = { orgId, role: "author" as const, notify: "never" as const };
		for (const input of [
			{ ...base, sites: [{ siteId: siteB, role: "editor" as const }] },
			{ ...base, role: "company_admin" as const },
			{ ...base, teamIds: ["team-x"] },
		]) {
			// oxlint-disable-next-line no-await-in-loop -- one refusal at a time
			expect(await handleUpsertInvitation(ctx, ravi, "x@example.com", input)).toMatchObject({
				success: false,
			});
		}
		expect(
			await handleUpsertInvitation(ctx, ravi, "asha@example.com", {
				...base,
				sites: [{ siteId: siteA, role: "editor" }],
			}),
		).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
		expect(
			await handleUpsertInvitation(ctx, asha, "y@example.com", {
				...base,
				sites: [{ siteId: siteA, role: "editor" }],
			}),
		).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
		const pending = await cp.selectFrom("_emdash_org_invites").select("email").execute();
		expect(pending).toEqual([]);
	});
});
