import { Role } from "@emdash-cms/auth";
import { Kysely, SqliteDialect } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { openNodeSqliteDatabase } from "../../../src/db/node-sqlite-compat.js";
import { type FgaTuple, parseObject, parseSubject } from "../../../src/multisite/fga/model.js";
import {
	deleteTuple,
	objectTuples,
	readTuples,
	removeOrgTuplesForUser,
	writeTuple,
} from "../../../src/multisite/fga/tuples.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createOrganization, createSite, setOrgMember } from "../../../src/multisite/repository.js";
import { createTeam, deleteTeam } from "../../../src/multisite/teams.js";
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
		for (const userId of ["u1", "u2", "u3"]) await setOrgMember(db, orgId, userId, Role.AUTHOR);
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

	it("refuses subjects outside the object's organization, whoever the caller is", async () => {
		const otherTeam = (await createTeam(db, { orgId: otherOrgId, slug: "ops", name: "Ops" })).id;
		await expect(
			writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:stranger"), null),
		).rejects.toMatchObject({ code: "NOT_A_MEMBER" });
		await expect(
			writeTuple(
				db,
				tuple(`collection:${siteId}/posts`, "editor", `team:${otherTeam}#member`),
				null,
			),
		).rejects.toMatchObject({ code: "INVALID_TUPLE" });
		expect((await readTuples(db, { orgId })).items).toEqual([]);
	});

	it("gives a folder or entry one parent and refuses parent cycles", async () => {
		const a = `folder:${siteId}/a`;
		const b = `folder:${siteId}/b`;
		const c = `folder:${siteId}/c`;
		await writeTuple(db, tuple(b, "parent", a), null);
		await writeTuple(db, tuple(c, "parent", b), null);
		// c is below b, which is below a: a can't move under c, nor b under c.
		await expect(writeTuple(db, tuple(a, "parent", c), null)).rejects.toMatchObject({
			code: "INVALID_TUPLE",
			message: expect.stringMatching(/inside the object/),
		});
		await expect(
			writeTuple(db, tuple(b, "parent", `folder:${siteId}/x`), null),
		).rejects.toMatchObject({
			code: "INVALID_TUPLE",
			message: expect.stringMatching(/already has a parent/),
		});
		const entry = `entry:${siteId}/posts/E1`;
		await writeTuple(db, tuple(entry, "parent", c), null);
		await expect(writeTuple(db, tuple(entry, "parent", a), null)).rejects.toMatchObject({
			code: "INVALID_TUPLE",
		});
		// Writing the same parent again is not a second parent.
		await expect(writeTuple(db, tuple(entry, "parent", c), null)).resolves.toMatchObject({
			created: false,
		});
	});

	it("keeps one parent when two writes give one folder different parents at once", async () => {
		const child = `folder:${siteId}/child`;
		const results = await Promise.allSettled([
			writeTuple(db, tuple(child, "parent", `folder:${siteId}/p1`), null),
			writeTuple(db, tuple(child, "parent", `folder:${siteId}/p2`), null),
		]);
		expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
		const refused = results.find((result) => result.status === "rejected");
		expect(refused?.status === "rejected" ? refused.reason : null).toMatchObject({
			code: "INVALID_TUPLE",
		});
		const stored = await objectTuples(db, tuple(child, "parent", `folder:${siteId}/p1`).object);
		expect(stored.filter((row) => row.relation === "parent")).toHaveLength(1);
	});

	it("refuses the second of two concurrent transactions that would make a parent cycle", async () => {
		const a = `folder:${siteId}/ra`;
		const b = `folder:${siteId}/rb`;
		let wrote = (): void => {};
		let commit = (): void => {};
		const firstWrote = new Promise<void>((resolve) => {
			wrote = resolve;
		});
		const mayCommit = new Promise<void>((resolve) => {
			commit = resolve;
		});
		// The first transaction stays open after its write while the second starts.
		const first = db.transaction().execute(async (trx) => {
			await writeTuple(trx, tuple(a, "parent", b), null);
			wrote();
			await mayCommit;
		});
		await firstWrote;
		const second = db.transaction().execute((trx) => writeTuple(trx, tuple(b, "parent", a), null));
		await new Promise((resolve) => setTimeout(resolve, 100));
		commit();
		await expect(first).resolves.toBeUndefined();
		await expect(second).rejects.toMatchObject({
			code: "INVALID_TUPLE",
			message: expect.stringMatching(/inside the object/),
		});
	});

	it("refuses a second parent in the database, whoever writes it", async () => {
		const row = {
			object_type: "folder",
			object_id: `${siteId}/d`,
			relation: "parent",
			subject_relation: "",
			org_id: orgId,
			site_id: siteId,
			created_by: null,
			created_at: new Date().toISOString(),
		};
		await db
			.insertInto("_emdash_fga_tuples")
			.values({ ...row, subject_type: "folder", subject_id: `${siteId}/a` })
			.execute();
		await expect(
			db
				.insertInto("_emdash_fga_tuples")
				.values({ ...row, subject_type: "folder", subject_id: `${siteId}/b` })
				.execute(),
		).rejects.toThrow();
		// Other relations on the same object are unaffected.
		await db
			.insertInto("_emdash_fga_tuples")
			.values({ ...row, relation: "viewer", subject_type: "user", subject_id: "u1" })
			.execute();
	});

	it("reports a grant stored by a concurrent write as existing, once", async () => {
		const editor = tuple(`collection:${siteId}/posts`, "editor", "user:u1");
		const results = await Promise.all([
			writeTuple(db, editor, "a"),
			writeTuple(db, editor, "b"),
			writeTuple(db, editor, "c"),
		]);
		expect(results.filter((result) => result.created)).toHaveLength(1);
		expect(await objectTuples(db, editor.object)).toHaveLength(1);
	});

	it("defaults created_at to the same ISO format the code writes", async () => {
		await db
			.insertInto("_emdash_fga_tuples")
			.values({
				object_type: "collection",
				object_id: `${siteId}/posts`,
				relation: "viewer",
				subject_type: "user",
				subject_id: "u2",
				subject_relation: "",
				org_id: orgId,
				site_id: siteId,
				created_by: null,
			})
			.execute();
		const [row] = (await readTuples(db, { orgId })).items;
		expect(row?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
	});

	it("deletes a team's grants with the team", async () => {
		await writeTuple(
			db,
			tuple(`collection:${siteId}/posts`, "editor", `team:${teamId}#member`),
			null,
		);
		await writeTuple(db, tuple(`organization:${orgId}`, "admin", `team:${teamId}#member`), null);
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:u1"), null);
		const removed = await deleteTeam(db, teamId);
		expect(removed).toHaveLength(2);
		expect((await readTuples(db, { orgId })).items.map((item) => item.subject.id)).toEqual(["u1"]);
	});

	it("returns the grants it removes when a person leaves", async () => {
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:u1"), null);
		const removed = await removeOrgTuplesForUser(db, orgId, "u1");
		expect(removed.map((item) => item.relation)).toEqual(["editor"]);
	});
});

it("cascades site and organization deletes on Node SQLite, which turns foreign keys on", async () => {
	const database = openNodeSqliteDatabase(":memory:");
	const db = new Kysely<ControlPlaneDatabase>({ dialect: new SqliteDialect({ database }) });
	try {
		await runControlPlaneMigrations(db);
		const orgId = (await createOrganization(db, { slug: "svasa", name: "Svasa" })).id;
		const siteId = (
			await createSite(db, {
				orgId,
				slug: "life",
				name: "Svasa Life",
				databaseRef: "default",
				hostnames: ["life.example.com"],
			})
		).id;
		await setOrgMember(db, orgId, "u1", Role.AUTHOR);
		await writeTuple(db, tuple(`collection:${siteId}/posts`, "editor", "user:u1"), null);
		await db.deleteFrom("_emdash_site_hosts").where("site_id", "=", siteId).execute();
		await db.deleteFrom("_emdash_sites").where("id", "=", siteId).execute();
		expect((await readTuples(db, { orgId })).items).toEqual([]);
	} finally {
		await db.destroy();
	}
});
