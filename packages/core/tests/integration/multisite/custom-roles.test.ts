import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleAddMember,
	handleAssignRole,
	handleCreateOrg,
	handleCreateRole,
	handleCreateTeam,
	handleAddTeamMember,
	handleDeleteRole,
	handleGetOrg,
	handleListRoles,
	handleRemoveMember,
	handleUnassignRole,
	handleUpdateRole,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { levelForRequest } from "../../../src/multisite/custom-access.js";
import { resolveSiteAccess } from "../../../src/multisite/custom-roles.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createSite, setSiteRoleOverride } from "../../../src/multisite/repository.js";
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
const sam: MultiSiteActor = { id: "user-sam", role: Role.SUBSCRIBER };

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

const careersEditor = {
	name: "Careers editor",
	slug: "careers-editor",
	description: "HR",
	grants: [{ collection: "careers", actions: ["view", "create", "edit", "publish"] as const }],
	media: "upload" as const,
	settings: "none" as const,
};

function roleInput(input: typeof careersEditor) {
	return {
		...input,
		grants: input.grants.map((grant) => ({ ...grant, actions: [...grant.actions] })),
	};
}

describeEachDialect("multi-site custom roles", (dialect) => {
	let db: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let homes: string;
	let life: string;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, name] of [
			[admin.id, "admin@example.com", "Admin"],
			[priya.id, "priya@example.com", "Priya"],
			[ravi.id, "ravi@example.com", "Ravi"],
			[sam.id, "sam@example.com", "Sam"],
		] as const) {
			await db.db
				.insertInto("users")
				.values({
					id,
					email,
					name,
					role: id === admin.id ? Role.ADMIN : Role.SUBSCRIBER,
					email_verified: 1,
				})
				.execute();
		}
		const multiSite = {
			controlPlane: { url: "control" },
			databases: {},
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
			actorIp: "203.0.113.9",
		};
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "svasa", name: "Svasa" })).id;
		homes = (
			await createSite(controlPlane, {
				orgId,
				slug: "homes",
				name: "Svasa Homes",
				databaseRef: "default",
				hostnames: ["homes.example.com"],
			})
		).id;
		life = (
			await createSite(controlPlane, {
				orgId,
				slug: "life",
				name: "Svasa Life",
				databaseRef: "default",
				hostnames: ["life.example.com"],
			})
		).id;
		ok(await handleAddMember(ctx, admin, orgId, { email: "priya@example.com", role: Role.ADMIN }));
		ok(await handleAddMember(ctx, admin, orgId, { email: "ravi@example.com", role: Role.EDITOR }));
		ok(await handleAddMember(ctx, admin, orgId, { email: "sam@example.com", role: Role.AUTHOR }));
	});

	afterEach(async () => {
		await teardownForDialect(db);
	});

	const auditActions = async () =>
		(
			await db.db
				.selectFrom("audit_logs")
				.select(["action"])
				.where("action", "like", "custom_role_%")
				.execute()
		).map((row) => row.action);

	it("creates, lists, updates and deletes roles, and audits every change", async () => {
		const role = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
		expect(role).toMatchObject({
			name: "Careers editor",
			grants: [{ collection: "careers", actions: ["view", "create", "edit", "publish"] }],
			media: "upload",
			settings: "none",
		});
		const updated = ok(
			await handleUpdateRole(ctx, priya, orgId, role.id, {
				...roleInput(careersEditor),
				grants: [
					{ collection: "careers", actions: ["publish", "view", "publish"] },
					{ collection: "*", actions: ["view"] },
				],
			}),
		);
		expect(updated.grants).toEqual([
			{ collection: "*", actions: ["view"] },
			{ collection: "careers", actions: ["view", "publish"] },
		]);
		expect(ok(await handleListRoles(ctx, ravi, orgId))).toMatchObject({
			canManage: false,
			items: [{ id: role.id }],
		});
		expect((ok(await handleGetOrg(ctx, priya, orgId)).roles ?? []).map((r) => r.id)).toEqual([
			role.id,
		]);
		ok(await handleDeleteRole(ctx, priya, orgId, role.id));
		expect(ok(await handleListRoles(ctx, priya, orgId)).items).toEqual([]);
		expect(await auditActions()).toEqual(
			expect.arrayContaining(["custom_role_create", "custom_role_update", "custom_role_delete"]),
		);
	});

	it("lets only the organization's Admins manage roles", async () => {
		expect(await handleCreateRole(ctx, ravi, orgId, roleInput(careersEditor))).toMatchObject({
			success: false,
			error: { code: "FORBIDDEN" },
		});
		ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
		expect(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor))).toMatchObject({
			success: false,
			error: { code: "SLUG_TAKEN" },
		});
	});

	describe("resolution", () => {
		it("gives a role on one site, at the highest level it needs, and leaves other sites alone", async () => {
			const role = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
			ok(await handleAssignRole(ctx, priya, orgId, role.id, { siteId: homes, userId: sam.id }));
			const access = await resolveSiteAccess(controlPlane, homes, sam.id);
			expect(access?.role).toBe(Role.EDITOR);
			expect(access?.custom?.collections).toEqual({
				careers: ["view", "create", "edit", "publish"],
			});
			expect(levelForRequest(access!.custom!, "/_emdash/api/content/stories", "GET")).toBeNull();
			expect(await resolveSiteAccess(controlPlane, life, sam.id)).toEqual({
				role: Role.AUTHOR,
				custom: null,
			});
		});

		it("adds up roles given to a person and their teams", async () => {
			const careers = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
			const stories = ok(
				await handleCreateRole(ctx, priya, orgId, {
					...roleInput(careersEditor),
					name: "Stories reviewer",
					slug: "stories-reviewer",
					grants: [{ collection: "stories", actions: ["view", "approve"] }],
					media: "none",
					settings: "view",
				}),
			);
			const agency = ok(
				await handleCreateTeam(ctx, priya, orgId, { name: "Agency", slug: "agency" }),
			);
			ok(await handleAddTeamMember(ctx, priya, orgId, agency.id, sam.id));
			ok(await handleAssignRole(ctx, priya, orgId, careers.id, { siteId: null, userId: sam.id }));
			ok(
				await handleAssignRole(ctx, priya, orgId, stories.id, { siteId: null, teamId: agency.id }),
			);
			const access = await resolveSiteAccess(controlPlane, life, sam.id);
			expect(access?.custom).toMatchObject({
				collections: {
					careers: ["view", "create", "edit", "publish"],
					stories: ["view", "approve"],
				},
				media: "upload",
				settings: "view",
			});
			expect(access?.custom?.roles.map((r) => r.name)).toEqual([
				"Careers editor",
				"Stories reviewer",
			]);
		});

		it("puts a site's role first, then the site's built-in override, then the organization's role", async () => {
			const careers = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
			const viewer = ok(
				await handleCreateRole(ctx, priya, orgId, {
					...roleInput(careersEditor),
					name: "Viewer",
					slug: "viewer",
					grants: [{ collection: "*", actions: ["view"] }],
					media: "none",
				}),
			);
			ok(await handleAssignRole(ctx, priya, orgId, viewer.id, { siteId: null, userId: ravi.id }));
			expect((await resolveSiteAccess(controlPlane, life, ravi.id))?.custom?.roles).toEqual([
				{ id: viewer.id, name: "Viewer" },
			]);
			await setSiteRoleOverride(controlPlane, life, ravi.id, Role.AUTHOR);
			expect(await resolveSiteAccess(controlPlane, life, ravi.id)).toEqual({
				role: Role.AUTHOR,
				custom: null,
			});
			ok(await handleAssignRole(ctx, priya, orgId, careers.id, { siteId: life, userId: ravi.id }));
			expect((await resolveSiteAccess(controlPlane, life, ravi.id))?.custom?.roles).toEqual([
				{ id: careers.id, name: "Careers editor" },
			]);
		});

		it("never narrows the organization's Admins", async () => {
			const role = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
			ok(await handleAssignRole(ctx, admin, orgId, role.id, { siteId: homes, userId: priya.id }));
			expect(await resolveSiteAccess(controlPlane, homes, priya.id)).toEqual({
				role: Role.ADMIN,
				custom: null,
			});
		});

		it("takes effect on the next check when a role is taken back, changed or deleted", async () => {
			const role = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
			const { assignment } = ok(
				await handleAssignRole(ctx, priya, orgId, role.id, { siteId: homes, userId: sam.id }),
			);
			ok(
				await handleUpdateRole(ctx, priya, orgId, role.id, {
					...roleInput(careersEditor),
					grants: [{ collection: "careers", actions: ["view"] }],
					media: "none",
				}),
			);
			expect((await resolveSiteAccess(controlPlane, homes, sam.id))?.role).toBe(Role.CONTRIBUTOR);
			expect(ok(await handleUnassignRole(ctx, priya, orgId, role.id, assignment.id)).removed).toBe(
				true,
			);
			expect((await resolveSiteAccess(controlPlane, homes, sam.id))?.custom).toBeNull();
			ok(await handleAssignRole(ctx, priya, orgId, role.id, { siteId: homes, userId: sam.id }));
			ok(await handleDeleteRole(ctx, priya, orgId, role.id));
			expect(await resolveSiteAccess(controlPlane, homes, sam.id)).toEqual({
				role: Role.AUTHOR,
				custom: null,
			});
			expect(await auditActions()).toEqual(
				expect.arrayContaining(["custom_role_assign", "custom_role_unassign"]),
			);
		});

		it("refuses people outside the organization, and takes roles back when someone leaves", async () => {
			const role = ok(await handleCreateRole(ctx, priya, orgId, roleInput(careersEditor)));
			expect(
				await handleAssignRole(ctx, priya, orgId, role.id, { siteId: null, userId: "user-out" }),
			).toMatchObject({ success: false, error: { code: "NOT_A_MEMBER" } });
			ok(await handleAssignRole(ctx, priya, orgId, role.id, { siteId: null, userId: sam.id }));
			ok(await handleRemoveMember(ctx, priya, orgId, sam.id));
			expect(ok(await handleListRoles(ctx, priya, orgId)).items[0]?.assignments).toEqual([]);
			expect(await resolveSiteAccess(controlPlane, homes, sam.id)).toBeNull();
		});
	});
});
