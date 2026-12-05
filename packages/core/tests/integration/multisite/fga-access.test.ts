import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
	handleAddMember,
	handleAddTeamMember,
	handleCheckAccess,
	handleCreateOrg,
	handleCreateTeam,
	handleGrantAccess,
	handleListAccess,
	handleRevokeAccess,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createSite, removeOrgMember } from "../../../src/multisite/repository.js";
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

describeEachDialect("multi-site resource access API", (dialect) => {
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

	async function auditActions(): Promise<string[]> {
		const rows = await db.db
			.selectFrom("audit_logs")
			.select("action")
			.where("action", "like", "fga_%")
			.orderBy("timestamp")
			.execute();
		return rows.map((row) => row.action);
	}

	const grant = (object: string, relation: string, subject: string) => ({
		object,
		relation,
		subject,
	});

	it("lets an organization Admin grant, list, check and revoke, and audits each change", async () => {
		const editor = grant(`collection:${life}/news`, "editor", `user:${ravi.id}`);
		const created = ok(await handleGrantAccess(ctx, priya, orgId, editor));
		expect(created).toMatchObject({
			created: true,
			grant: { ...editor, siteId: life, createdBy: priya.id },
		});
		expect(ok(await handleGrantAccess(ctx, priya, orgId, editor)).created).toBe(false);

		const listed = ok(await handleListAccess(ctx, priya, orgId, { siteId: life }));
		expect(listed.items).toHaveLength(1);
		expect(ok(await handleListAccess(ctx, priya, orgId, { siteId: homes })).items).toEqual([]);

		const check = ok(
			await handleCheckAccess(ctx, priya, orgId, {
				userId: ravi.id,
				relation: "viewer",
				object: `entry:${life}/news/01E`,
			}),
		);
		expect(check.allowed).toBe(true);
		expect(check.path.at(-1)).toBe(`user:${ravi.id}`);

		expect(ok(await handleRevokeAccess(ctx, priya, orgId, editor))).toEqual({ removed: true });
		expect(ok(await handleRevokeAccess(ctx, priya, orgId, editor))).toEqual({ removed: false });
		expect(await auditActions()).toEqual(["fga_tuple_write", "fga_tuple_delete"]);
	});

	it("gives a team access through its members", async () => {
		const team = ok(await handleCreateTeam(ctx, priya, orgId, { name: "News", slug: "news" }));
		ok(await handleAddTeamMember(ctx, priya, orgId, team.id, sam.id));
		ok(
			await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`site:${homes}`, "approver", `team:${team.id}#member`),
			),
		);
		const check = ok(
			await handleCheckAccess(ctx, admin, orgId, {
				userId: sam.id,
				relation: "approver",
				object: `entry:${homes}/posts/01E`,
			}),
		);
		expect(check.allowed).toBe(true);
	});

	it("refuses people who can't manage the organization's members", async () => {
		const result = await handleGrantAccess(
			ctx,
			sam,
			orgId,
			grant(`site:${life}`, "admin", `user:${sam.id}`),
		);
		expect(result.success).toBe(false);
		expect((await handleListAccess(ctx, sam, orgId, {})).success).toBe(false);
		expect(
			(
				await handleCheckAccess(ctx, sam, orgId, {
					userId: sam.id,
					relation: "admin",
					object: `site:${life}`,
				})
			).success,
		).toBe(false);
		expect(await auditActions()).toEqual([]);
	});

	it("keeps grants inside the organization", async () => {
		const other = ok(await handleCreateOrg(ctx, admin, { slug: "tresa", name: "Tresa" })).id;
		const tresa = (
			await createSite(controlPlane, {
				orgId: other,
				slug: "tresa",
				name: "Tresa",
				databaseRef: "default",
				hostnames: ["tresa.example.com"],
			})
		).id;
		const outsideTeam = ok(await handleCreateTeam(ctx, admin, other, { name: "Ops", slug: "ops" }));

		const foreignSite = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`site:${tresa}`, "admin", `user:${ravi.id}`),
		);
		expect(foreignSite).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
		const stranger = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`collection:${life}/news`, "editor", "user:user-nobody"),
		);
		expect(stranger).toMatchObject({ success: false, error: { code: "NOT_A_MEMBER" } });
		const foreignTeam = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`collection:${life}/news`, "editor", `team:${outsideTeam.id}#member`),
		);
		expect(foreignTeam).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
		const foreignRevoke = await handleRevokeAccess(
			ctx,
			priya,
			orgId,
			grant(`site:${tresa}`, "admin", `user:${ravi.id}`),
		);
		expect(foreignRevoke).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
		const foreignCheck = await handleCheckAccess(ctx, priya, orgId, {
			userId: ravi.id,
			relation: "admin",
			object: `site:${tresa}`,
		});
		expect(foreignCheck).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
	});

	it("refuses grants the model doesn't allow", async () => {
		for (const bad of [
			grant(`site:${life}`, "organization", `organization:${orgId}`),
			grant(`collection:${life}/news`, "owner", `user:${ravi.id}`),
			grant(`collection:${life}/news`, "editor", `site:${life}#admin`),
			grant("collection:not a site", "editor", `user:${ravi.id}`),
		]) {
			const result = await handleGrantAccess(ctx, priya, orgId, bad);
			expect(result, JSON.stringify(bad)).toMatchObject({
				success: false,
				error: { code: "VALIDATION_ERROR" },
			});
		}
		expect(await auditActions()).toEqual([]);
	});

	it("drops a person's grants when they leave the organization", async () => {
		ok(
			await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`collection:${life}/news`, "editor", `user:${ravi.id}`),
			),
		);
		await removeOrgMember(controlPlane, orgId, ravi.id);
		expect(ok(await handleListAccess(ctx, admin, orgId, {})).items).toEqual([]);
	});
});
