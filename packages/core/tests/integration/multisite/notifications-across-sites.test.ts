import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { handleNotificationsAcrossSites } from "../../../src/api/handlers/notifications.js";
import type { Database } from "../../../src/database/types.js";
import { syncSiteUser } from "../../../src/multisite/identity.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { createOrganization, createSite, setOrgMember } from "../../../src/multisite/repository.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { NotificationRepository } from "../../../src/notifications/repository.js";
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
] as const;

function expectData<T>(
	result: { success: true; data: T } | { success: false; error: { code: string } },
): T {
	if (!result.success) throw new Error(`Expected success, got ${result.error.code}`);
	return result.data;
}

describeEachDialect("notifications across companies", (dialect) => {
	let plane: DialectTestContext;
	const sites = new Map<string, DialectTestContext>();
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let tresa: string;
	let svasa: string;
	let regalium: string;

	const siteDb = (id: string) => sites.get(id)!.db as Kysely<Database>;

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
					role: Role.SUBSCRIBER,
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

		// Asha edits for Tresa and Svasa and only subscribes to Regalium.
		await setOrgMember(controlPlane, motors.id, "user-asha", Role.EDITOR);
		await setOrgMember(controlPlane, homes.id, "user-asha", Role.EDITOR);
		await setOrgMember(controlPlane, other.id, "user-asha", Role.SUBSCRIBER);
		for (const [siteId, role] of [
			[tresa, Role.EDITOR],
			[svasa, Role.EDITOR],
			[regalium, Role.SUBSCRIBER],
		] as const) {
			for (const person of PEOPLE) {
				await syncSiteUser(
					siteDb(siteId),
					{
						id: person.id,
						email: `${person.id}@example.com`,
						name: person.name,
						avatarUrl: null,
						role,
						emailVerified: true,
						disabled: false,
					} as never,
					role as never,
				);
			}
		}
	});

	afterEach(async () => {
		for (const site of sites.values()) await teardownForDialect(site);
		sites.clear();
		await teardownForDialect(plane);
	});

	async function notify(siteId: string, subject: string) {
		const [id] = await new NotificationRepository(siteDb(siteId)).create([
			{ userId: "user-asha", kind: "mention", actorId: "user-ravi", subject },
		]);
		return id!;
	}

	it("lists each editorial site's notifications and unread count, and never opens other sites", async () => {
		await notify(tresa, "Tresa hero");
		await notify(tresa, "Tresa prices");
		const read = await notify(svasa, "Svasa brochure");
		await new NotificationRepository(siteDb(svasa)).markRead(
			"user-asha",
			[read],
			new Date().toISOString(),
		);
		await notify(regalium, "Regalium only");

		const opened: string[] = [];
		const result = expectData(
			await handleNotificationsAcrossSites(
				{
					controlPlane,
					siteDatabase: async (id) => {
						opened.push(id);
						return sites.get(id)?.db ?? null;
					},
				},
				{ id: "user-asha", role: Role.SUBSCRIBER },
				{ status: "all", limit: 20 },
			),
		);
		expect(result.sites.map((entry) => entry.site.name)).toEqual(["Svasa Homes", "Tresa Motors"]);
		const bySite = new Map(result.sites.map((entry) => [entry.site.name, entry.data]));
		expect(bySite.get("Tresa Motors")?.unreadCount).toBe(2);
		expect(
			bySite
				.get("Tresa Motors")
				?.items.map((item) => item.subject)
				.toSorted(),
		).toEqual(["Tresa hero", "Tresa prices"]);
		expect(bySite.get("Tresa Motors")?.items[0]?.actor?.name).toBe("Ravi");
		expect(bySite.get("Svasa Homes")?.unreadCount).toBe(0);
		expect(bySite.get("Svasa Homes")?.items).toHaveLength(1);
		expect(opened).not.toContain(regalium);
	});

	it("marks a site it can't open as failed and still lists the others", async () => {
		await notify(tresa, "Tresa hero");
		const result = expectData(
			await handleNotificationsAcrossSites(
				{
					controlPlane,
					siteDatabase: async (id) => (id === svasa ? null : (sites.get(id)?.db ?? null)),
				},
				{ id: "user-asha", role: Role.SUBSCRIBER },
				{ status: "unread", limit: 5 },
			),
		);
		expect(result.sites.find((entry) => entry.site.id === svasa)?.error).toBe(true);
		expect(result.sites.find((entry) => entry.site.id === tresa)?.data?.items).toHaveLength(1);
	});
});
