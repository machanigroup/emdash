import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
	handleEditorialCommentCreate,
	handleEditorialMentionable,
	handleEditorialThreadCreate,
	type EditorialActor,
	type EditorialEntryRef,
} from "../../../src/api/handlers/editorial-comments.js";
import type { EmDashConfig } from "../../../src/astro/integration/runtime.js";
import type { RequestSite, SiteRouter } from "../../../src/astro/middleware/site.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import type { Database } from "../../../src/database/types.js";
import {
	deliverEditorialCommentNotifications,
	type EditorialCommentCreated,
} from "../../../src/editorial/notifications.js";
import { syncSiteUser } from "../../../src/multisite/identity.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import {
	createOrganization,
	createSite,
	removeOrgMember,
	setOrgMember,
	setSiteRoleOverride,
} from "../../../src/multisite/repository.js";
import { createSiteServices, type SiteServices } from "../../../src/multisite/site-services.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { NotificationRepository } from "../../../src/notifications/repository.js";
import type { EmailMessage } from "../../../src/plugins/types.js";
import { runWithContext } from "../../../src/request-context.js";
import {
	describeEachDialect,
	setupForDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const ANCHOR = { type: "entry" } as const;

// Control-plane accounts. Deployment roles are Subscriber except Asha, a deployment Admin.
const PEOPLE = [
	{ id: "user-ada", name: "Ada Lovelace", role: Role.SUBSCRIBER },
	{ id: "user-grace", name: "Grace Hopper", role: Role.SUBSCRIBER },
	{ id: "user-lin", name: "Lin Chen", role: Role.SUBSCRIBER },
	{ id: "user-sub", name: "Sam Subscriber", role: Role.SUBSCRIBER },
	{ id: "user-other", name: "Olga Other", role: Role.SUBSCRIBER },
	{ id: "user-asha", name: "Asha Admin", role: Role.ADMIN },
	{ id: "user-gone", name: "Gita Gone", role: Role.SUBSCRIBER },
] as const;

function expectData<T>(
	result: { success: true; data: T } | { success: false; error: { code: string } },
): T {
	if (!result.success) throw new Error(`Expected success, got ${result.error.code}`);
	return result.data;
}

describeEachDialect("editorial comments on a multi-site site", (dialect) => {
	let plane: DialectTestContext;
	let site: DialectTestContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let siteDb: Kysely<Database>;
	let siteId: string;
	let orgId: string;
	let services: SiteServices;
	let mainEmails: { message: EmailMessage; source: string }[];
	let entry: EditorialEntryRef;

	const ada: EditorialActor = { id: "user-ada", role: Role.EDITOR };
	const asSite = <T>(fn: () => Promise<T>) =>
		runWithContext({ editMode: false, siteId, siteServices: services }, fn);

	beforeEach(async () => {
		plane = await setupForDialect(dialect);
		site = await setupForDialectWithCollections(dialect);
		controlPlane = plane.db.withTables<ControlPlaneDatabase>();
		siteDb = site.db;
		await runControlPlaneMigrations(controlPlane);
		await plane.db
			.insertInto("users")
			.values(
				PEOPLE.map((person) => ({
					id: person.id,
					email: `${person.id}@example.com`,
					name: person.name,
					role: person.role,
					email_verified: 1,
				})),
			)
			.execute();

		const org = await createOrganization(controlPlane, { slug: "tresa", name: "Tresa" });
		const other = await createOrganization(controlPlane, { slug: "regalium", name: "Regalium" });
		orgId = org.id;
		siteId = (
			await createSite(controlPlane, {
				orgId,
				slug: "tresa-motors",
				name: "Tresa Motors",
				databaseRef: "tresa",
				hostnames: ["tresa.example"],
			})
		).id;
		await setOrgMember(controlPlane, orgId, "user-ada", Role.EDITOR);
		await setOrgMember(controlPlane, orgId, "user-grace", Role.AUTHOR);
		await setOrgMember(controlPlane, orgId, "user-lin", Role.EDITOR);
		await setSiteRoleOverride(controlPlane, siteId, "user-lin", Role.SUBSCRIBER);
		await setOrgMember(controlPlane, orgId, "user-sub", Role.SUBSCRIBER);
		await setOrgMember(controlPlane, orgId, "user-gone", Role.EDITOR);
		await setOrgMember(controlPlane, other.id, "user-other", Role.EDITOR);

		// Ada and Gita have opened the site before, so it has copies of their accounts.
		for (const id of ["user-ada", "user-gone"]) {
			await syncSiteUser(
				siteDb,
				{
					id,
					email: `${id}@example.com`,
					name: PEOPLE.find((person) => person.id === id)!.name,
					avatarUrl: null,
					role: Role.EDITOR,
					emailVerified: true,
					disabled: false,
				},
				Role.EDITOR,
			);
		}

		mainEmails = [];
		const mainSite = { siteId: "site-main" } as RequestSite;
		const router = {
			controlPlane,
			controlAccounts: plane.db,
			deployment: { multiSite: { databases: {}, controlPlane: {} } } as unknown as EmDashConfig,
			siteById: async () => mainSite,
		} as unknown as SiteRouter;
		const runOnSite = (async (_site: RequestSite, fn: (runtime: never) => Promise<unknown>) =>
			fn({
				email: {
					isAvailable: () => true,
					send: vi.fn(async (message: EmailMessage, source: string) => {
						mainEmails.push({ message, source });
					}),
				},
			} as never)) as Parameters<typeof createSiteServices>[2];
		await controlPlane
			.insertInto("_emdash_sites")
			.values({
				id: "site-main",
				org_id: orgId,
				slug: "machani-group",
				name: "Machani Group",
				database_ref: "default",
				storage_ref: null,
				status: "active",
				created_at: "2000-01-01T00:00:00.000Z",
			})
			.execute();
		services = createSiteServices(router, siteId, runOnSite, "https://cms.example.com");

		const item = await new ContentRepository(siteDb).create({
			type: "post",
			data: { title: "Spring offers" },
			authorId: "user-ada",
		});
		entry = { collection: "post", id: item.id };
	});

	afterEach(async () => {
		await teardownForDialect(site);
		await teardownForDialect(plane);
	});

	it("lists the site's organization members who can comment, not every account", async () => {
		const found = expectData(await asSite(() => handleEditorialMentionable(siteDb, entry, "")));
		// Lin's role on this site is Subscriber; Sam is a Subscriber; Olga is in another
		// organization; Asha is a deployment Admin but not a member.
		expect(found.items.map((person) => person.id)).toEqual(["user-ada", "user-gone", "user-grace"]);
		expect(JSON.stringify(found)).not.toContain("@example.com");

		const grace = expectData(await asSite(() => handleEditorialMentionable(siteDb, entry, "gra")));
		expect(grace.items).toEqual([{ id: "user-grace", name: "Grace Hopper", avatarUrl: null }]);
	});

	it("accepts a mention of a member who hasn't opened the site yet, and copies their account", async () => {
		expect(
			await siteDb
				.selectFrom("users")
				.select("id")
				.where("id", "=", "user-grace")
				.executeTakeFirst(),
		).toBeUndefined();

		const thread = expectData(
			await asSite(() =>
				handleEditorialThreadCreate(siteDb, ada, entry, {
					anchor: ANCHOR,
					body: "<@user-grace> can you check the prices?",
				}),
			),
		);
		expect(thread.mentions).toEqual([{ id: "user-grace", name: "Grace Hopper", avatarUrl: null }]);
		const copy = await siteDb
			.selectFrom("users")
			.select(["role", "disabled"])
			.where("id", "=", "user-grace")
			.executeTakeFirstOrThrow();
		expect(copy).toEqual({ role: Role.AUTHOR, disabled: 0 });
	});

	it("refuses mentions of people without editorial access to this site", async () => {
		for (const id of ["user-lin", "user-sub", "user-other"]) {
			const result = await asSite(() =>
				handleEditorialThreadCreate(siteDb, ada, entry, { anchor: ANCHOR, body: `<@${id}> ?` }),
			);
			expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
		}
		// Gita was removed from the organization but her copy is still enabled here.
		await removeOrgMember(controlPlane, orgId, "user-gone");
		const removed = await asSite(() =>
			handleEditorialThreadCreate(siteDb, ada, entry, { anchor: ANCHOR, body: "<@user-gone> ?" }),
		);
		expect(removed).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
		const copy = await siteDb
			.selectFrom("users")
			.select("disabled")
			.where("id", "=", "user-gone")
			.executeTakeFirstOrThrow();
		expect(copy.disabled).toBe(1);
	});

	it("notifies only people who still have access, and emails through the main site", async () => {
		let created: EditorialCommentCreated | undefined;
		const thread = expectData(
			await asSite(() =>
				handleEditorialThreadCreate(siteDb, { id: "user-gone", role: Role.EDITOR }, entry, {
					anchor: ANCHOR,
					body: "Prices look off",
				}),
			),
		);
		expectData(
			await asSite(() =>
				handleEditorialCommentCreate(
					siteDb,
					ada,
					entry,
					thread.id,
					{ body: "<@user-grace> agreed, can you fix them?" },
					(value) => {
						created = value;
					},
				),
			),
		);
		await removeOrgMember(controlPlane, orgId, "user-gone");

		const result = await deliverEditorialCommentNotifications(
			siteDb,
			{ email: null, adminBaseUrl: async () => "https://tresa.example/_emdash", site: services },
			created!,
		);
		expect(result).toEqual({ notified: 1, emailed: 1 });

		const repo = new NotificationRepository(siteDb);
		expect((await repo.listForUser("user-gone", { limit: 10 })).items).toEqual([]);
		expect((await repo.listForUser("user-grace", { limit: 10 })).items.map((n) => n.kind)).toEqual([
			"mention",
		]);
		expect(mainEmails.map(({ message, source }) => [message.to, source])).toEqual([
			["user-grace@example.com", "emdash-editorial"],
		]);
		expect(mainEmails[0]!.message.text).toContain(
			`https://cms.example.com/_emdash/admin/content/post/${entry.id}?site=${siteId}&thread=${thread.id}`,
		);
	});
});
