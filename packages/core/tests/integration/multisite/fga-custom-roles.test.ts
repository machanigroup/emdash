import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleAddMember,
	handleAddTeamMember,
	handleAssignRole,
	handleCheckAccess,
	handleCreateOrg,
	handleCreateRole,
	handleCreateTeam,
	handleImportCustomRoles,
	handleListAccess,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { relationsForActions } from "../../../src/multisite/fga/from-custom-roles.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createSite } from "../../../src/multisite/repository.js";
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

describeEachDialect("custom roles copied into resource access", (dialect) => {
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
			siteDatabase: async () => db.db,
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

	async function grants(): Promise<string[]> {
		const page = ok(await handleListAccess(ctx, admin, orgId, { limit: 100 }));
		return page.items.map((item) => `${item.object}#${item.relation}@${item.subject}`).toSorted();
	}

	async function fgaAudits(): Promise<number> {
		const rows = await db.db
			.selectFrom("audit_logs")
			.select("action")
			.where("action", "like", "fga_%")
			.execute();
		return rows.length;
	}

	it("reports what a site role maps to and the gaps, and writes nothing", async () => {
		const role = ok(await handleCreateRole(ctx, admin, orgId, roleInput(careersEditor)));
		ok(await handleAssignRole(ctx, admin, orgId, role.id, { siteId: homes, userId: sam.id }));

		const report = ok(await handleImportCustomRoles(ctx, admin, orgId));
		expect(report.mappings).toEqual([
			expect.objectContaining({
				roleId: role.id,
				subject: `user:${sam.id}`,
				siteId: homes,
				object: `collection:${homes}/careers`,
				relations: ["viewer", "editor"],
			}),
		]);
		expect(report.gaps).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ reason: "actions_not_carried_over", detail: "careers: publish" }),
				expect.objectContaining({ reason: "media_or_settings" }),
			]),
		);
		expect(await grants()).toEqual([]);
		expect(await fgaAudits()).toBe(0);
		expect(await controlPlane.selectFrom("_emdash_fga_tuples").selectAll().execute()).toEqual([]);
	});

	it("maps a team's organization role on each site where it applies", async () => {
		const team = ok(await handleCreateTeam(ctx, admin, orgId, { name: "Legal", slug: "legal" }));
		ok(await handleAddTeamMember(ctx, admin, orgId, team.id, ravi.id));
		const reviewer = ok(
			await handleCreateRole(ctx, admin, orgId, {
				name: "Reviewer",
				slug: "reviewer",
				grants: [{ collection: "pages", actions: ["view", "approve"] }],
				media: "none",
				settings: "none",
			}),
		);
		ok(await handleAssignRole(ctx, admin, orgId, reviewer.id, { siteId: null, teamId: team.id }));
		const narrow = ok(
			await handleCreateRole(ctx, admin, orgId, {
				name: "Life reader",
				slug: "life-reader",
				grants: [{ collection: "posts", actions: ["view"] }],
				media: "none",
				settings: "none",
			}),
		);
		ok(await handleAssignRole(ctx, admin, orgId, narrow.id, { siteId: life, userId: ravi.id }));

		const report = ok(await handleImportCustomRoles(ctx, admin, orgId));
		expect(report.gaps).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ reason: "narrower_on_site", siteId: life }),
			]),
		);
		expect(
			report.mappings.map((m) => `${m.object}#${m.relations.join(",")}@${m.subject}`).toSorted(),
		).toEqual(
			[
				`collection:${homes}/pages#viewer,approver@team:${team.id}#member`,
				`collection:${life}/posts#viewer@user:${ravi.id}`,
			].toSorted(),
		);
		// Nothing was stored, so the role, not a grant, is what allows it.
		const check = ok(
			await handleCheckAccess(ctx, admin, orgId, {
				userId: ravi.id,
				relation: "approver",
				object: `entry:${homes}/pages/01E`,
			}),
		);
		expect(check.allowed).toBe(false);
	});

	it("maps All collections to the site's collections", async () => {
		const all = ok(
			await handleCreateRole(ctx, admin, orgId, {
				name: "Everything editor",
				slug: "everything",
				grants: [{ collection: "*", actions: ["view", "create", "edit", "publish", "delete"] }],
				media: "none",
				settings: "none",
			}),
		);
		ok(await handleAssignRole(ctx, admin, orgId, all.id, { siteId: homes, userId: sam.id }));
		const collections = await db.db.selectFrom("_emdash_collections").select("slug").execute();
		const report = ok(await handleImportCustomRoles(ctx, admin, orgId));
		expect(report.mappings).toHaveLength(collections.length);
		for (const mapping of report.mappings) {
			expect(mapping.relations).toEqual(["viewer", "editor", "publisher"]);
		}
		expect(report.gaps).toEqual([]);
		expect(await grants()).toEqual([]);
	});

	it("refuses people who can't manage the organization's members", async () => {
		const result = await handleImportCustomRoles(ctx, sam, orgId);
		expect(result.success).toBe(false);
	});
});

describe("relationsForActions", () => {
	it("maps to a relation only when the role has every action it allows", () => {
		expect(relationsForActions(["view"])).toEqual({ relations: ["viewer"], left: [] });
		expect(relationsForActions(["view", "create"])).toEqual({
			relations: ["viewer", "creator"],
			left: [],
		});
		expect(relationsForActions(["edit"])).toEqual({ relations: ["viewer"], left: ["edit"] });
		expect(relationsForActions(["view", "create", "edit"])).toEqual({
			relations: ["viewer", "editor"],
			left: [],
		});
		expect(relationsForActions(["view", "publish"])).toEqual({
			relations: ["viewer"],
			left: ["publish"],
		});
		expect(relationsForActions(["view", "delete"])).toEqual({
			relations: ["viewer", "deleter"],
			left: [],
		});
		expect(relationsForActions(["view", "create", "edit", "publish", "delete", "approve"])).toEqual(
			{
				relations: ["viewer", "editor", "publisher", "approver"],
				left: [],
			},
		);
		expect(relationsForActions([])).toEqual({ relations: [], left: [] });
	});
});
