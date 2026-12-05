import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { type FgaTuple, parseObject, parseSubject } from "../../../src/multisite/fga/model.js";
import {
	deleteTuple,
	objectTuples,
	readTuples,
	removeOrgTuplesForUser,
	writeTuple,
} from "../../../src/multisite/fga/tuples.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createOrganization, createSite } from "../../../src/multisite/repository.js";
import { createTeam } from "../../../src/multisite/teams.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

function tuple(object: string, relation: string, subject: string): FgaTuple {
	const parsedObject = parseObject(object);
	const parsedSubject = parseSubject(subject);
	if (!parsedObject || !parsedSubject) throw new Error(`bad tuple ${object} ${subject}`);
	return { object: parsedObject, relation, subject: parsedSubject };
}

describeEachDialect("control-plane FGA tuples", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let otherOrgId: string;
	let siteId: string;
	let teamId: string;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		db = ctx.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(db);
		orgId = (await createOrganization(db, { slug: "svasa", name: "Svasa" })).id;
		otherOrgId = (await createOrganization(db, { slug: "tresa", name: "Tresa" })).id;
		siteId = (
			await createSite(db, {
				orgId,
				slug: "life",
				name: "Svasa Life",
				databaseRef: "default",
				hostnames: ["life.example.com"],
			})
		).id;
		teamId = (await createTeam(db, { orgId, slug: "news", name: "News" })).id;
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("runs 010 again without failing", async () => {
		const m010 = await import("../../../src/multisite/migrations/010_fga_tuples.js");
		await m010.up(ctx.db);
		await expect(readTuples(db, { orgId })).resolves.toEqual({ items: [] });
	});

	it("writes a tuple once, scoped to its organization and site", async () => {
		const editor = tuple(`collection:${siteId}/posts`, "editor", "user:u1");
		const first = await writeTuple(db, editor, "admin");
		expect(first.created).toBe(true);
		expect(first.tuple).toMatchObject({ orgId, siteId, createdBy: "admin" });
		const again = await writeTuple(db, editor, "someone-else");
		expect(again.created).toBe(false);
		expect(again.tuple.createdBy).toBe("admin");
		expect(await objectTuples(db, editor.object)).toHaveLength(1);
	});

	it("scopes team and organization objects to their organization", async () => {
		const team = await writeTuple(
			db,
			tuple(`organization:${orgId}`, "admin", `team:${teamId}#member`),
			null,
		);
		expect(team.tuple).toMatchObject({ orgId, siteId: null });
		expect(team.tuple.subject).toEqual({ type: "team", id: teamId, relation: "member" });
	});

	it("refuses tuples the model doesn't allow and objects that don't exist", async () => {
		await expect(
			writeTuple(db, tuple(`collection:${siteId}/posts`, "site", "site:01OTHER"), null),
		).rejects.toMatchObject({ code: "INVALID_TUPLE" });
		await expect(
			writeTuple(db, tuple("collection:01NOSITE/posts", "editor", "user:u1"), null),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		await expect(
			writeTuple(db, tuple("organization:01NOORG", "admin", "user:u1"), null),
		).rejects.toMatchObject({
			code: "NOT_FOUND",
		});
	});

	it("deletes a tuple and reports whether it was there", async () => {
		const editor = tuple(`collection:${siteId}/posts`, "editor", `team:${teamId}#member`);
		await writeTuple(db, editor, null);
		expect(await deleteTuple(db, editor)).toMatchObject({ relation: "editor" });
		expect(await deleteTuple(db, editor)).toBeNull();
		expect(await objectTuples(db, editor.object)).toEqual([]);
	});

	it("reads an organization's tuples with filters and pages", async () => {
		for (let i = 0; i < 5; i++) {
			await writeTuple(db, tuple(`entry:${siteId}/posts/E${i}`, "editor", "user:u1"), null);
		}
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "viewer", "user:u2"), null);
		await writeTuple(db, tuple(`collection:${siteId}/posts_archive`, "viewer", "user:u2"), null);
		await writeTuple(db, tuple(`site:${siteId}`, "editor", "user:u3"), null);

		const first = await readTuples(db, { orgId }, { limit: 3 });
		expect(first.items).toHaveLength(3);
		expect(first.nextCursor).toBeDefined();
		const rest = await readTuples(db, { orgId }, { limit: 100, cursor: first.nextCursor });
		expect(rest.items).toHaveLength(5);
		expect(rest.nextCursor).toBeUndefined();

		expect(
			(await readTuples(db, { orgId, subject: { type: "user", id: "u1" } })).items,
		).toHaveLength(5);
		expect((await readTuples(db, { orgId, relation: "viewer" })).items).toHaveLength(2);
		const within = await readTuples(db, {
			orgId,
			within: { type: "collection", id: `${siteId}/posts` },
		});
		expect(within.items.map((item) => item.object.id).toSorted()).toEqual([
			`${siteId}/posts`,
			`${siteId}/posts/E0`,
			`${siteId}/posts/E1`,
			`${siteId}/posts/E2`,
			`${siteId}/posts/E3`,
			`${siteId}/posts/E4`,
		]);
		expect((await readTuples(db, { orgId: otherOrgId })).items).toEqual([]);
	});

	it("removes a person's tuples in one organization when they leave it", async () => {
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:u1"), null);
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:u2"), null);
		await removeOrgTuplesForUser(db, orgId, "u1");
		const left = await readTuples(db, { orgId });
		expect(left.items.map((item) => item.subject.id)).toEqual(["u2"]);
	});

	it("drops a site's tuples with the site and an organization's with the organization", async () => {
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:u1"), null);
		await writeTuple(db, tuple(`organization:${orgId}`, "member", "user:u1"), null);
		await db.deleteFrom("_emdash_site_hosts").where("site_id", "=", siteId).execute();
		await db.deleteFrom("_emdash_sites").where("id", "=", siteId).execute();
		expect((await readTuples(db, { orgId })).items).toHaveLength(1);
		await db.deleteFrom("_emdash_teams").where("org_id", "=", orgId).execute();
		await db.deleteFrom("_emdash_orgs").where("id", "=", orgId).execute();
		expect((await readTuples(db, { orgId })).items).toEqual([]);
	});
});
