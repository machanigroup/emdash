import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { createFgaEvaluator } from "../../../src/multisite/fga/evaluator.js";
import { formatObject, parseObject, parseSubject } from "../../../src/multisite/fga/model.js";
import { writeTuple } from "../../../src/multisite/fga/tuples.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createOrganization, createSite } from "../../../src/multisite/repository.js";
import { addTeamMember, createTeam } from "../../../src/multisite/teams.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

describeEachDialect("FGA evaluator on the control plane", (dialect) => {
	let ctx: DialectTestContext;
	let db: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let siteId: string;
	let otherSiteId: string;
	let teamId: string;

	async function grant(object: string, relation: string, subject: string) {
		const o = parseObject(object);
		const s = parseSubject(subject);
		if (!o || !s) throw new Error("bad tuple");
		await writeTuple(db, { object: o, relation, subject: s }, null);
	}

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		db = ctx.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(db);
		orgId = (await createOrganization(db, { slug: "svasa", name: "Svasa" })).id;
		const otherOrg = (await createOrganization(db, { slug: "tresa", name: "Tresa" })).id;
		siteId = (
			await createSite(db, {
				orgId,
				slug: "life",
				name: "Svasa Life",
				databaseRef: "default",
				hostnames: ["life.example.com"],
			})
		).id;
		otherSiteId = (
			await createSite(db, {
				orgId: otherOrg,
				slug: "tresa",
				name: "Tresa",
				databaseRef: "default",
				hostnames: ["tresa.example.com"],
			})
		).id;
		teamId = (await createTeam(db, { orgId, slug: "news", name: "News" })).id;
		await db
			.insertInto("_emdash_org_members")
			.values({ org_id: orgId, user_id: "nina", role: 10 })
			.execute();
		for (const userId of ["olga", "carl"]) {
			await db
				.insertInto("_emdash_org_members")
				.values({ org_id: orgId, user_id: userId, role: 10 })
				.execute();
		}
		await addTeamMember(db, teamId, "nina");
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("checks inheritance from the organization down to an entry", async () => {
		await grant(`organization:${orgId}`, "admin", "user:olga");
		await grant(`collection:${siteId}/news`, "approver", `team:${teamId}#member`);
		const fga = createFgaEvaluator(db);
		const entry = { type: "entry" as const, id: `${siteId}/news/01E` };
		expect(await fga.check("olga", "publisher", entry)).toBe(true);
		expect(await fga.check("nina", "approver", entry)).toBe(true);
		expect(await fga.check("nina", "editor", entry)).toBe(false);
		expect(await fga.check("olga", "admin", { type: "site", id: otherSiteId })).toBe(false);
	});

	it("lists the collections a person edits", async () => {
		await grant(`collection:${siteId}/posts`, "editor", "user:carl");
		await grant(`collection:${siteId}/news`, "viewer", "user:carl");
		const fga = createFgaEvaluator(db);
		const editable = await fga.listObjects("carl", "editor", "collection", { orgId });
		expect(editable.map(formatObject)).toEqual([`collection:${siteId}/posts`]);
		const viewable = await fga.listObjects("carl", "viewer", "collection", {
			orgId,
			candidates: [`${siteId}/pages`],
		});
		expect(viewable.map(formatObject)).toEqual([
			`collection:${siteId}/news`,
			`collection:${siteId}/posts`,
		]);
	});
});
