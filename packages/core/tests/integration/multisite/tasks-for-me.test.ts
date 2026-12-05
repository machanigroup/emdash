import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { handleForMeAcrossSites } from "../../../src/api/handlers/for-me.js";
import { handleInsightsAcrossSites } from "../../../src/api/handlers/insights.js";
import { handleTaskCreate } from "../../../src/api/handlers/tasks.js";
import type { EmDashConfig } from "../../../src/astro/integration/runtime.js";
import type { RequestSite, SiteRouter } from "../../../src/astro/middleware/site.js";
import type { Database } from "../../../src/database/types.js";
import { syncSiteUser } from "../../../src/multisite/identity.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createOrganization, createSite, setOrgMember } from "../../../src/multisite/repository.js";
import { createSiteServices } from "../../../src/multisite/site-services.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	describeEachDialect,
	setupForDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const PEOPLE = [
	{ id: "user-asha", name: "Asha" },
	{ id: "user-ravi", name: "Ravi" },
	{ id: "user-mina", name: "Mina" },
	{ id: "user-root", name: "Root" },
] as const;

function expectData<T>(
	result: { success: true; data: T } | { success: false; error: { code: string } },
): T {
	if (!result.success) throw new Error(`Expected success, got ${result.error.code}`);
	return result.data;
}

describeEachDialect("tasks and For me across companies", (dialect) => {
	let plane: DialectTestContext;
	const sites = new Map<string, DialectTestContext>();
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let tresa: string;
	let svasa: string;
	let regalium: string;

	const siteDb = (id: string) => sites.get(id)!.db as Kysely<Database>;
	const ctx = () => ({
		controlPlane,
		siteDatabase: async (id: string) => sites.get(id)?.db ?? null,
	});

	async function copyAccount(siteId: string, userId: string, role: number) {
		await syncSiteUser(
			siteDb(siteId),
			{
				id: userId,
				email: `${userId}@example.com`,
				name: PEOPLE.find((person) => person.id === userId)!.name,
				avatarUrl: null,
				role,
				emailVerified: true,
				disabled: false,
			} as never,
			role as never,
		);
	}

	beforeEach(async () => {
		plane = await setupForDialect(dialect);
		controlPlane = plane.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		await plane.db
			.insertInto("users")
			.values(
				PEOPLE.map((person) => ({
					id: person.id,
					email: `${person.id}@example.com`,
					name: person.name,
					role: person.id === "user-root" ? Role.ADMIN : Role.SUBSCRIBER,
					email_verified: 1,
				})),
			)
			.execute();

		const motors = await createOrganization(controlPlane, { slug: "tresa", name: "Tresa" });
		const homes = await createOrganization(controlPlane, { slug: "svasa", name: "Svasa" });
		const other = await createOrganization(controlPlane, { slug: "regalium", name: "Regalium" });
		const add = async (orgId: string, slug: string, name: string) =>
			(
				await createSite(controlPlane, {
					orgId,
					slug,
					name,
					databaseRef: slug,
					hostnames: [`${slug}.example`],
				})
			).id;
		tresa = await add(motors.id, "tresa-motors", "Tresa Motors");
		svasa = await add(homes.id, "svasa-homes", "Svasa Homes");
		regalium = await add(other.id, "regalium", "Regalium");
		for (const id of [tresa, svasa, regalium])
			sites.set(id, await setupForDialectWithCollections(dialect));

		// Asha edits for Tresa and Svasa, Ravi only for Tresa, Mina only for Regalium.
		await setOrgMember(controlPlane, motors.id, "user-asha", Role.EDITOR);
		await setOrgMember(controlPlane, homes.id, "user-asha", Role.EDITOR);
		await setOrgMember(controlPlane, motors.id, "user-ravi", Role.CONTRIBUTOR);
		await setOrgMember(controlPlane, other.id, "user-mina", Role.EDITOR);
		await copyAccount(tresa, "user-asha", Role.EDITOR);
		await copyAccount(svasa, "user-asha", Role.EDITOR);
		await copyAccount(regalium, "user-mina", Role.EDITOR);
	});

	afterEach(async () => {
		for (const site of sites.values()) await teardownForDialect(site);
		sites.clear();
		await teardownForDialect(plane);
	});

	function services(siteId: string) {
		const router = {
			controlPlane,
			controlAccounts: plane.db,
			deployment: { multiSite: { databases: {}, controlPlane: {} } } as unknown as EmDashConfig,
			siteById: async () => ({ siteId }) as RequestSite,
		} as unknown as SiteRouter;
		return createSiteServices(
			router,
			siteId,
			(async () => null) as never,
			"https://cms.example.com",
		);
	}

	it("assigns a member who hasn't opened the site, and refuses someone from another company", async () => {
		const asha = { id: "user-asha", role: Role.EDITOR };
		const toRavi = await handleTaskCreate(
			siteDb(tresa),
			asha,
			{ title: "Check prices", assigneeId: "user-ravi", dueDate: "2026-12-06" },
			{ site: services(tresa) },
		);
		expect(expectData(toRavi.result).task.assignee).toMatchObject({
			id: "user-ravi",
			name: "Ravi",
		});

		const toMina = await handleTaskCreate(
			siteDb(tresa),
			asha,
			{ title: "Nope", assigneeId: "user-mina" },
			{ site: services(tresa) },
		);
		expect(!toMina.result.success && toMina.result.error.code).toBe("TASK_ASSIGNEE_INVALID");
	});

	it("lists tasks from both companies for a person in both, and never reads other companies", async () => {
		const root = { id: "user-root", role: Role.EDITOR };
		await copyAccount(tresa, "user-root", Role.EDITOR);
		await copyAccount(svasa, "user-root", Role.EDITOR);
		await copyAccount(regalium, "user-root", Role.EDITOR);
		for (const [siteId, title] of [
			[tresa, "Tresa hero"],
			[svasa, "Svasa brochure"],
			[regalium, "Regalium only"],
		] as const) {
			expectData(
				(
					await handleTaskCreate(siteDb(siteId), root, {
						title,
						assigneeId: siteId === regalium ? "user-mina" : "user-asha",
					})
				).result,
			);
		}
		const opened: string[] = [];
		const inbox = expectData(
			await handleForMeAcrossSites(
				{
					controlPlane,
					siteDatabase: async (id) => {
						opened.push(id);
						return sites.get(id)?.db ?? null;
					},
				},
				{ id: "user-asha", role: Role.SUBSCRIBER },
				{ limit: 20 },
			),
		);
		expect(inbox.sites.map((entry) => [entry.site.name, entry.site.orgName])).toEqual([
			["Svasa Homes", "Svasa"],
			["Tresa Motors", "Tresa"],
		]);
		expect(
			inbox.sites.flatMap((entry) => entry.data?.tasks.items.map((task) => task.title) ?? []),
		).toEqual(["Svasa brochure", "Tresa hero"]);
		expect(opened).not.toContain(regalium);
	});

	it("compares insights on every site for Deployment Admins, and on a member's Editor sites otherwise", async () => {
		const all = expectData(
			await handleInsightsAcrossSites(ctx(), { id: "user-root", role: Role.ADMIN }),
		);
		expect(all.items.map((item) => item.siteName).toSorted()).toEqual([
			"Regalium",
			"Svasa Homes",
			"Tresa Motors",
		]);
		expect(all.items.every((item) => item.counts !== null)).toBe(true);

		const asha = expectData(
			await handleInsightsAcrossSites(ctx(), { id: "user-asha", role: Role.SUBSCRIBER }),
		);
		expect(asha.items.map((item) => item.siteName)).toEqual(["Svasa Homes", "Tresa Motors"]);
		const ravi = expectData(
			await handleInsightsAcrossSites(ctx(), { id: "user-ravi", role: Role.SUBSCRIBER }),
		);
		expect(ravi.items).toEqual([]);
	});
});
