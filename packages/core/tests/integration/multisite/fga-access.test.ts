import { Role } from "@emdash-cms/auth";
import { type Kysely, sql } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
	handleAddMember,
	handleAddTeamMember,
	handleCheckAccess,
	handleCreateOrg,
	handleCreateTeam,
	handleDeleteTeam,
	handleGrantAccess,
	handleListAccess,
	handleRemoveMember,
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
			resourceAccess: true,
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

	async function auditActions(status = "success"): Promise<string[]> {
		const rows = await db.db
			.selectFrom("audit_logs")
			.select("action")
			.where("action", "like", "fga_%")
			.where("status", "=", status)
			.orderBy("timestamp")
			.execute();
		return rows.map((row) => row.action);
	}

	async function auditSources(): Promise<unknown[]> {
		const rows = await db.db
			.selectFrom("audit_logs")
			.select("details")
			.where("action", "=", "fga_tuple_delete")
			.orderBy("timestamp")
			.execute();
		return rows.map((row) => (JSON.parse(String(row.details)) as { source?: string }).source);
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

	it("refuses grants while resource access is off, but still lists and revokes", async () => {
		const editor = grant(`collection:${life}/news`, "editor", `user:${ravi.id}`);
		ok(await handleGrantAccess(ctx, priya, orgId, editor));
		const off: MultiSiteHandlerContext = {
			...ctx,
			deployment: { ...ctx.deployment, multiSite: { ...ctx.config, resourceAccess: false } },
		};
		expect(
			await handleGrantAccess(off, priya, orgId, grant(`site:${life}`, "viewer", `user:${sam.id}`)),
		).toMatchObject({ success: false, error: { code: "RESOURCE_ACCESS_OFF" } });
		expect(ok(await handleListAccess(off, priya, orgId, {})).items).toHaveLength(1);
		// Revoking only narrows access, so a bad grant can go before access is back on.
		expect(ok(await handleRevokeAccess(off, priya, orgId, editor))).toEqual({ removed: true });
		expect(ok(await handleListAccess(off, priya, orgId, {})).items).toEqual([]);
		expect(await auditActions()).toEqual(["fga_tuple_write", "fga_tuple_delete"]);
		expect(await auditActions("failure")).toEqual(["fga_tuple_write"]);
	});

	it("stores no grant it can't audit", async () => {
		await db.db.schema.dropTable("audit_logs").execute();
		const result = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`collection:${life}/news`, "editor", `user:${ravi.id}`),
		);
		expect(result.success).toBe(false);
		expect(await controlPlane.selectFrom("_emdash_fga_tuples").selectAll().execute()).toEqual([]);
	});

	it("audits refused attempts as failures", async () => {
		await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`collection:${life}/news`, "editor", "user:user-nobody"),
		);
		await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`collection:${life}/news`, "constructor", `user:${ravi.id}`),
		);
		expect(await auditActions("failure")).toEqual(["fga_tuple_write", "fga_tuple_write"]);
		expect(await auditActions()).toEqual([]);
	});

	it("audits permission refusals and malformed revokes as failures", async () => {
		const editor = grant(`collection:${life}/news`, "editor", `user:${ravi.id}`);
		// Sam is an Author: he can't manage the organization's members.
		expect(await handleGrantAccess(ctx, sam, orgId, editor)).toMatchObject({ success: false });
		expect(await handleRevokeAccess(ctx, sam, orgId, editor)).toMatchObject({ success: false });
		expect(
			await handleRevokeAccess(ctx, priya, orgId, grant("nonsense", "editor", `user:${ravi.id}`)),
		).toMatchObject({ success: false });
		expect(await auditActions("failure")).toEqual([
			"fga_tuple_write",
			"fga_tuple_delete",
			"fga_tuple_delete",
		]);
		expect(await auditActions()).toEqual([]);
	});

	it("audits grants and revokes that fail unexpectedly", async () => {
		const editor = grant(`collection:${life}/news`, "editor", `user:${ravi.id}`);
		await sql`DROP TABLE _emdash_fga_tuples`.execute(controlPlane);
		const error = console.error;
		console.error = () => {};
		try {
			expect(await handleGrantAccess(ctx, priya, orgId, editor)).toMatchObject({
				success: false,
				error: { code: "MULTISITE_ERROR" },
			});
			expect(await handleRevokeAccess(ctx, priya, orgId, editor)).toMatchObject({
				success: false,
				error: { code: "MULTISITE_ERROR" },
			});
		} finally {
			console.error = error;
		}
		expect(await auditActions("failure")).toEqual(["fga_tuple_write", "fga_tuple_delete"]);
	});

	it("answers prototype names as unknown relations, not errors", async () => {
		for (const relation of ["constructor", "__proto__", "toString"]) {
			const granted = await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`collection:${life}/news`, relation, `user:${ravi.id}`),
			);
			expect(granted, relation).toMatchObject({
				success: false,
				error: { code: "VALIDATION_ERROR" },
			});
			const checked = await handleCheckAccess(ctx, priya, orgId, {
				userId: ravi.id,
				relation,
				object: `collection:${life}/news`,
			});
			expect(checked, relation).toMatchObject({
				success: false,
				error: { code: "VALIDATION_ERROR" },
			});
		}
	});

	it("grants an entry by its id only, never by slug or a missing id", async () => {
		// The site's content table, with the two columns the check reads.
		await db.db.schema
			.createTable("ec_post")
			.addColumn("id", "text", (col) => col.primaryKey())
			.addColumn("slug", "text")
			.execute();
		await sql`INSERT INTO ec_post (id, slug) VALUES ('01ENTRYREAL', 'hello-world')`.execute(db.db);
		const byId = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`entry:${life}/post/01ENTRYREAL`, "editor", `user:${sam.id}`),
		);
		expect(byId).toMatchObject({ success: true, data: { created: true } });
		const bySlug = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`entry:${life}/post/hello-world`, "editor", `user:${sam.id}`),
		);
		expect(bySlug).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR", message: expect.stringMatching(/not its slug/) },
		});
		const missing = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`entry:${life}/post/01NOPE`, "editor", `user:${sam.id}`),
		);
		expect(missing).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
		const noCollection = await handleGrantAccess(
			ctx,
			priya,
			orgId,
			grant(`entry:${life}/nothing/01ENTRYREAL`, "editor", `user:${sam.id}`),
		);
		expect(noCollection).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
	});

	it("audits an existing grant once, however often it's granted", async () => {
		const editor = grant(`collection:${life}/news`, "editor", `user:${ravi.id}`);
		const results = await Promise.all([
			handleGrantAccess(ctx, priya, orgId, editor),
			handleGrantAccess(ctx, priya, orgId, editor),
		]);
		expect(results.filter((result) => ok(result).created)).toHaveLength(1);
		expect(await auditActions()).toEqual(["fga_tuple_write"]);
	});

	it("audits the grants removed with a member or a team", async () => {
		const team = ok(await handleCreateTeam(ctx, priya, orgId, { name: "News", slug: "news" }));
		ok(
			await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`collection:${life}/news`, "editor", `user:${ravi.id}`),
			),
		);
		ok(
			await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`site:${homes}`, "viewer", `team:${team.id}#member`),
			),
		);
		ok(await handleRemoveMember(ctx, priya, orgId, ravi.id));
		ok(await handleDeleteTeam(ctx, priya, orgId, team.id));
		expect(await auditSources()).toEqual(["member_removed", "team_deleted"]);
		expect(ok(await handleListAccess(ctx, admin, orgId, {})).items).toEqual([]);
	});

	it("keeps a member or a team, and their grants, when their removal can't be audited", async () => {
		const team = ok(await handleCreateTeam(ctx, priya, orgId, { name: "News", slug: "news" }));
		ok(
			await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`collection:${life}/news`, "editor", `user:${ravi.id}`),
			),
		);
		ok(
			await handleGrantAccess(
				ctx,
				priya,
				orgId,
				grant(`site:${homes}`, "viewer", `team:${team.id}#member`),
			),
		);
		await db.db.schema.dropTable("audit_logs").execute();
		expect((await handleRemoveMember(ctx, priya, orgId, ravi.id)).success).toBe(false);
		expect((await handleDeleteTeam(ctx, priya, orgId, team.id)).success).toBe(false);
		expect(await controlPlane.selectFrom("_emdash_fga_tuples").selectAll().execute()).toHaveLength(
			2,
		);
		expect(
			await controlPlane
				.selectFrom("_emdash_org_members")
				.select("user_id")
				.where("user_id", "=", ravi.id)
				.execute(),
		).toHaveLength(1);
		expect(
			await controlPlane
				.selectFrom("_emdash_teams")
				.select("id")
				.where("id", "=", team.id)
				.execute(),
		).toHaveLength(1);
	});
});
