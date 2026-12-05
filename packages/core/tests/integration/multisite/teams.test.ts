import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleAddMember,
	handleAddTeamMember,
	handleCancelInvite,
	handleCreateOrg,
	handleCreateTeam,
	handleDeleteTeam,
	handleGetOrg,
	handleListSiteTeams,
	handleListTeams,
	handleRemoveMember,
	handleRemoveTeamMember,
	handleUpdateTeam,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import * as teamsMigration from "../../../src/multisite/migrations/006_teams.js";
import { acceptOrgInvites } from "../../../src/multisite/repository.js";
import { teamMemberIds, teamsForUser } from "../../../src/multisite/teams.js";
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
const outsider: MultiSiteActor = { id: "user-out", role: Role.SUBSCRIBER };

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describeEachDialect("multi-site teams", (dialect) => {
	let db: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let otherOrgId: string;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, name] of [
			[admin.id, "admin@example.com", "Admin"],
			[priya.id, "priya@example.com", "Priya"],
			[ravi.id, "ravi@example.com", "Ravi"],
			[sam.id, "sam@example.com", "Sam"],
			[outsider.id, "out@example.com", "Outsider"],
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
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "machani", name: "Machani Group" })).id;
		otherOrgId = ok(await handleCreateOrg(ctx, admin, { slug: "xarpie", name: "Xarpie" })).id;
		ok(await handleAddMember(ctx, admin, orgId, { email: "priya@example.com", role: Role.ADMIN }));
		ok(await handleAddMember(ctx, admin, orgId, { email: "ravi@example.com", role: Role.EDITOR }));
		ok(await handleAddMember(ctx, admin, orgId, { email: "sam@example.com", role: Role.AUTHOR }));
		ok(
			await handleAddMember(ctx, admin, otherOrgId, {
				email: "ravi@example.com",
				role: Role.ADMIN,
			}),
		);
	});

	afterEach(async () => {
		await teardownForDialect(db);
	});

	const auditRows = (action: string) =>
		db.db
			.selectFrom("audit_logs")
			.select(["actor_id", "actor_ip", "resource_type", "resource_id", "details"])
			.where("action", "=", action as never)
			.execute();

	describe("membership", () => {
		it("adds and removes members of the organization, and lists each team's members", async () => {
			const brand = ok(await handleCreateTeam(ctx, priya, orgId, { name: "Brand", slug: "brand" }));
			expect(ok(await handleAddTeamMember(ctx, priya, orgId, brand.id, ravi.id))).toEqual({
				userId: ravi.id,
				added: true,
			});
			ok(await handleAddTeamMember(ctx, priya, orgId, brand.id, sam.id));
			expect(ok(await handleAddTeamMember(ctx, priya, orgId, brand.id, ravi.id)).added).toBe(false);
			expect(await teamMemberIds(controlPlane, brand.id)).toEqual([ravi.id, sam.id]);

			expect(ok(await handleRemoveTeamMember(ctx, priya, orgId, brand.id, sam.id)).removed).toBe(
				true,
			);
			expect(ok(await handleRemoveTeamMember(ctx, priya, orgId, brand.id, sam.id)).removed).toBe(
				false,
			);
			const org = ok(await handleGetOrg(ctx, priya, orgId));
			expect(org.teams).toEqual([
				{ id: brand.id, orgId, slug: "brand", name: "Brand", memberIds: [ravi.id] },
			]);
			expect(org.members.map((member) => member.userId)).toContain(sam.id);
		});

		it("lets a person be in several teams", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			const legal = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Legal", slug: "legal" }));
			ok(await handleAddTeamMember(ctx, admin, orgId, brand.id, ravi.id));
			ok(await handleAddTeamMember(ctx, admin, orgId, legal.id, ravi.id));
			expect((await teamsForUser(controlPlane, orgId, ravi.id)).map((team) => team.slug)).toEqual([
				"brand",
				"legal",
			]);
		});

		it("refuses people who aren't members of the organization", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			expect(await handleAddTeamMember(ctx, admin, orgId, brand.id, outsider.id)).toMatchObject({
				success: false,
				error: { code: "NOT_A_MEMBER" },
			});
			expect(await teamMemberIds(controlPlane, brand.id)).toEqual([]);
		});

		it("takes a removed member out of the organization's teams only", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			const otherBrand = ok(
				await handleCreateTeam(ctx, admin, otherOrgId, { name: "Brand", slug: "brand" }),
			);
			ok(await handleAddTeamMember(ctx, admin, orgId, brand.id, ravi.id));
			ok(await handleAddTeamMember(ctx, admin, otherOrgId, otherBrand.id, ravi.id));
			ok(await handleRemoveMember(ctx, admin, orgId, ravi.id));
			expect(await teamMemberIds(controlPlane, brand.id)).toEqual([]);
			expect(await teamMemberIds(controlPlane, otherBrand.id)).toEqual([ravi.id]);
		});

		it("deletes a team without removing its members from the organization", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			ok(await handleAddTeamMember(ctx, admin, orgId, brand.id, ravi.id));
			ok(await handleDeleteTeam(ctx, priya, orgId, brand.id));
			const org = ok(await handleGetOrg(ctx, admin, orgId));
			expect(org.teams).toEqual([]);
			expect(org.members.map((member) => member.userId)).toContain(ravi.id);
			expect(await teamMemberIds(controlPlane, brand.id)).toEqual([]);
		});

		it("renames a team and changes its slug, keeping slugs unique in the organization", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			ok(await handleCreateTeam(ctx, admin, orgId, { name: "Legal", slug: "legal" }));
			expect(
				await handleCreateTeam(ctx, admin, orgId, { name: "Brand again", slug: "brand" }),
			).toMatchObject({ success: false, error: { code: "SLUG_TAKEN" } });
			expect(await handleUpdateTeam(ctx, admin, orgId, brand.id, { slug: "legal" })).toMatchObject({
				success: false,
				error: { code: "SLUG_TAKEN" },
			});
			const renamed = ok(
				await handleUpdateTeam(ctx, priya, orgId, brand.id, {
					name: "Brand and design",
					slug: "design",
				}),
			);
			expect(renamed).toMatchObject({ name: "Brand and design", slug: "design" });
			expect(ok(await handleUpdateTeam(ctx, priya, orgId, brand.id, { slug: "design" })).slug).toBe(
				"design",
			);
		});
	});

	describe("invitations", () => {
		it("puts someone invited into a team in it when they accept", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			const legal = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Legal", slug: "legal" }));
			expect(
				ok(
					await handleAddMember(ctx, priya, orgId, {
						email: "New@Example.com",
						role: Role.AUTHOR,
						teamIds: [brand.id, legal.id, brand.id],
					}),
				).status,
			).toBe("invited");
			const org = ok(await handleGetOrg(ctx, priya, orgId));
			expect(
				org.invites.find((invite) => invite.email === "new@example.com")?.teamIds.toSorted(),
			).toEqual([brand.id, legal.id].toSorted());

			ok(await handleDeleteTeam(ctx, admin, orgId, legal.id));
			const accepted: string[][] = [];
			await db.db
				.insertInto("users")
				.values({
					id: "user-new",
					email: "new@example.com",
					name: "New",
					role: 10,
					email_verified: 1,
				})
				.execute();
			expect(
				await acceptOrgInvites(controlPlane, "user-new", "new@example.com", {
					onAccepted: async (invites) => {
						accepted.push(...invites.map((invite) => invite.teamIds));
					},
				}),
			).toBe(1);
			expect(accepted).toEqual([[brand.id]]);
			expect(await teamMemberIds(controlPlane, brand.id)).toEqual(["user-new"]);
			expect(
				await controlPlane.selectFrom("_emdash_org_invite_teams").selectAll().execute(),
			).toEqual([]);
			const [created] = await auditRows("org_invite_create");
			expect(JSON.parse(created!.details!)).toMatchObject({ teamIds: [brand.id, legal.id] });
		});

		it("adds someone who already has an account to the teams straight away", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			expect(
				ok(
					await handleAddMember(ctx, admin, orgId, {
						email: "out@example.com",
						role: Role.EDITOR,
						teamIds: [brand.id],
					}),
				).status,
			).toBe("added");
			expect(await teamMemberIds(controlPlane, brand.id)).toEqual([outsider.id]);
			const rows = await auditRows("team_member_add");
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({ resource_type: "team", resource_id: brand.id });
		});

		it("forgets an invitation's teams when it is cancelled", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			ok(
				await handleAddMember(ctx, admin, orgId, {
					email: "gone@example.com",
					role: Role.AUTHOR,
					teamIds: [brand.id],
				}),
			);
			ok(await handleCancelInvite(ctx, admin, orgId, "gone@example.com"));
			expect(
				await controlPlane.selectFrom("_emdash_org_invite_teams").selectAll().execute(),
			).toEqual([]);
		});
	});

	describe("isolation between organizations", () => {
		it("keeps each organization's teams to itself, with the same slug allowed in both", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			const otherBrand = ok(
				await handleCreateTeam(ctx, admin, otherOrgId, { name: "Brand", slug: "brand" }),
			);
			expect(ok(await handleListTeams(ctx, admin, orgId)).items.map((team) => team.id)).toEqual([
				brand.id,
			]);
			expect(ok(await handleListTeams(ctx, ravi, otherOrgId)).items.map((team) => team.id)).toEqual(
				[otherBrand.id],
			);
		});

		it("refuses a team id from another organization on every route", async () => {
			const otherBrand = ok(
				await handleCreateTeam(ctx, admin, otherOrgId, { name: "Brand", slug: "brand" }),
			);
			const notFound = { success: false, error: { code: "NOT_FOUND" } };
			expect(
				await handleUpdateTeam(ctx, priya, orgId, otherBrand.id, { name: "Mine" }),
			).toMatchObject(notFound);
			expect(await handleDeleteTeam(ctx, priya, orgId, otherBrand.id)).toMatchObject(notFound);
			expect(await handleAddTeamMember(ctx, priya, orgId, otherBrand.id, sam.id)).toMatchObject(
				notFound,
			);
			expect(await handleRemoveTeamMember(ctx, priya, orgId, otherBrand.id, ravi.id)).toMatchObject(
				notFound,
			);
			expect(
				await handleAddMember(ctx, priya, orgId, {
					email: "someone@example.com",
					role: Role.AUTHOR,
					teamIds: [otherBrand.id],
				}),
			).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
			expect(
				await controlPlane
					.selectFrom("_emdash_org_invites")
					.select("email")
					.where("email", "=", "someone@example.com")
					.execute(),
			).toEqual([]);
			expect(ok(await handleListTeams(ctx, admin, otherOrgId)).items[0]).toMatchObject({
				name: "Brand",
				memberIds: [],
			});
		});

		it("lists a site's teams from its own organization, with names and without disabled accounts", async () => {
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			ok(await handleCreateTeam(ctx, admin, otherOrgId, { name: "Ops", slug: "ops" }));
			ok(await handleAddTeamMember(ctx, admin, orgId, brand.id, ravi.id));
			ok(await handleAddTeamMember(ctx, admin, orgId, brand.id, sam.id));
			await db.db.updateTable("users").set({ disabled: 1 }).where("id", "=", sam.id).execute();
			expect(ok(await handleListSiteTeams(controlPlane, db.db, orgId))).toEqual({
				items: [
					{
						id: brand.id,
						slug: "brand",
						name: "Brand",
						members: [{ userId: ravi.id, name: "Ravi", email: "ravi@example.com" }],
					},
				],
			});
		});
	});

	describe("permissions and the audit log", () => {
		it("lets only the organization's Admins and deployment Admins change teams", async () => {
			const forbidden = { success: false, error: { code: "FORBIDDEN" } };
			expect(
				await handleCreateTeam(ctx, ravi, orgId, { name: "Brand", slug: "brand" }),
			).toMatchObject(forbidden);
			const brand = ok(await handleCreateTeam(ctx, priya, orgId, { name: "Brand", slug: "brand" }));
			expect(await handleUpdateTeam(ctx, ravi, orgId, brand.id, { name: "Mine" })).toMatchObject(
				forbidden,
			);
			expect(await handleAddTeamMember(ctx, ravi, orgId, brand.id, ravi.id)).toMatchObject(
				forbidden,
			);
			expect(await handleRemoveTeamMember(ctx, sam, orgId, brand.id, ravi.id)).toMatchObject(
				forbidden,
			);
			expect(await handleDeleteTeam(ctx, sam, orgId, brand.id)).toMatchObject(forbidden);

			const list = ok(await handleListTeams(ctx, ravi, orgId));
			expect(list.canManage).toBe(false);
			expect(list.items.map((team) => team.name)).toEqual(["Brand"]);
			expect(ok(await handleListTeams(ctx, priya, orgId)).canManage).toBe(true);
			expect(ok(await handleListTeams(ctx, admin, orgId)).canManage).toBe(true);

			const notFound = { success: false, error: { code: "NOT_FOUND" } };
			expect(await handleListTeams(ctx, outsider, orgId)).toMatchObject(notFound);
			expect(await handleCreateTeam(ctx, outsider, orgId, { name: "X", slug: "x" })).toMatchObject(
				notFound,
			);
			expect(
				await handleCreateTeam(ctx, priya, otherOrgId, { name: "X", slug: "x" }),
			).toMatchObject(notFound);
			expect(
				ok(await handleCreateTeam(ctx, admin, otherOrgId, { name: "X", slug: "x" })).name,
			).toBe("X");
		});

		it("writes every change to the audit log", async () => {
			const brand = ok(await handleCreateTeam(ctx, priya, orgId, { name: "Brand", slug: "brand" }));
			ok(await handleUpdateTeam(ctx, priya, orgId, brand.id, { name: "Brand team" }));
			ok(await handleAddTeamMember(ctx, priya, orgId, brand.id, ravi.id));
			ok(await handleRemoveTeamMember(ctx, priya, orgId, brand.id, ravi.id));
			ok(await handleAddTeamMember(ctx, priya, orgId, brand.id, sam.id));
			ok(await handleDeleteTeam(ctx, priya, orgId, brand.id));

			const rows = await db.db
				.selectFrom("audit_logs")
				.select(["action", "actor_id", "actor_ip", "resource_type", "resource_id", "details"])
				.where("resource_type", "=", "team")
				.orderBy("id")
				.execute();
			expect(rows.map((row) => row.action).toSorted()).toEqual([
				"team_create",
				"team_delete",
				"team_member_add",
				"team_member_add",
				"team_member_remove",
				"team_update",
			]);
			for (const row of rows) {
				expect(row).toMatchObject({
					actor_id: priya.id,
					actor_ip: "203.0.113.9",
					resource_id: brand.id,
				});
				expect(JSON.parse(row.details!)).toMatchObject({ orgId });
			}
			const details = (action: string) =>
				JSON.parse(rows.find((row) => row.action === action)!.details!) as Record<string, unknown>;
			expect(details("team_update")).toMatchObject({
				from: { name: "Brand" },
				to: { name: "Brand team" },
			});
			expect(details("team_delete")).toMatchObject({ memberIds: [sam.id] });
			expect(details("team_member_remove")).toMatchObject({ userId: ravi.id });
		});

		it("writes nothing to the audit log when a change is refused", async () => {
			await handleCreateTeam(ctx, ravi, orgId, { name: "Brand", slug: "brand" });
			const brand = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
			await handleAddTeamMember(ctx, admin, orgId, brand.id, outsider.id);
			await handleDeleteTeam(ctx, ravi, orgId, brand.id);
			expect((await auditRows("team_create")).length).toBe(1);
			expect(await auditRows("team_member_add")).toEqual([]);
			expect(await auditRows("team_delete")).toEqual([]);
		});
	});

	it("can run the migration again after it has run", async () => {
		await teamsMigration.up(controlPlane);
		ok(await handleCreateTeam(ctx, admin, orgId, { name: "Brand", slug: "brand" }));
	});
});
