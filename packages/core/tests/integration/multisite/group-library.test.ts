import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	type GroupLibraryDeps,
	groupMediaFileUrl,
	handleAddBrandAdmin,
	handleGetBrandKit,
	handleGroupLibraryOverview,
	handleGroupMediaBulkUpdate,
	handleGroupMediaDelete,
	handleGroupMediaGet,
	handleGroupMediaList,
	handleGroupMediaReplace,
	handleGroupMediaUpdate,
	handleGroupMediaUpload,
	handleGroupMediaUsage,
	handleRemoveBrandAdmin,
	handleSaveBrandKit,
} from "../../../src/api/handlers/group-media.js";
import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { MediaUsageRepository } from "../../../src/database/repositories/media-usage.js";
import type { Database } from "../../../src/database/types.js";
import { extractMediaUsageOccurrences } from "../../../src/media/usage/extractor.js";
import { buildContentMediaUsageSourceKey } from "../../../src/media/usage/source-key.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { createStorage as createLocalStorage } from "../../../src/storage/local.js";
import type { Storage } from "../../../src/storage/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

const admin: MultiSiteActor = { id: "user-admin", role: Role.ADMIN };
const priya: MultiSiteActor = { id: "user-priya", role: Role.SUBSCRIBER };
const ravi: MultiSiteActor = { id: "user-ravi", role: Role.SUBSCRIBER };
const outsider: MultiSiteActor = { id: "user-out", role: Role.SUBSCRIBER };

const ONE_PIXEL_PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
	),
	(char) => char.charCodeAt(0),
);

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

function failure(result: { success: boolean; error?: { code: string }; status?: number }) {
	if (result.success) throw new Error("expected a failure");
	return { code: result.error!.code, status: result.status };
}

/** A 4x4 solid red PNG. */
const PNG_4X4 = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAQAAAAEAQMAAACTPww9AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURf8AAP///0EdNBEAAAABYktHRAH/Ai3eAAAAB3RJTUUH6gIcETMVn1ZhnwAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0wMi0yOFQxNzo1MToyMCswMDowMJE6EiQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMDItMjhUMTc6NTE6MjArMDA6MDDgZ6qYAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTAyLTI4VDE3OjUxOjIwKzAwOjAwt3KLRwAAAAtJREFUCNdjYIAAAAAIAAEvIN0xAAAAAElFTkSuQmCC",
	),
	(char) => char.charCodeAt(0),
);

const png = (filename = "logo.png") => ({
	bytes: ONE_PIXEL_PNG,
	filename,
	mimeType: "image/png",
});

describe("groupMediaFileUrl", () => {
	it("uses the storage's public URL when it is absolute", () => {
		const storage = createLocalStorage({
			directory: "/unused",
			baseUrl: "https://media.example.com",
		});
		expect(groupMediaFileUrl(storage, "https://admin.example.com", "group/01ABC.png")).toBe(
			"https://media.example.com/group/01ABC.png",
		);
	});

	it("serves from the admin host when the storage has no public address", () => {
		const storage = createLocalStorage({
			directory: "/unused",
			baseUrl: "/_emdash/api/media/file",
		});
		expect(groupMediaFileUrl(storage, "https://admin.example.com", "group/01ABC.png")).toBe(
			"https://admin.example.com/_emdash/api/multisite/group-media/file/group/01ABC.png",
		);
	});
});

describeEachDialect("Group library", (dialect) => {
	let db: DialectTestContext;
	let machaniDb: DialectTestContext;
	let regaliumDb: DialectTestContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let ctx: MultiSiteHandlerContext;
	let deps: GroupLibraryDeps;
	let storage: Storage;
	let directory: string;
	let machaniOrg: string;
	let regaliumOrg: string;
	let machaniSite: string;
	let regaliumSite: string;
	let today = "2026-12-05";

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		machaniDb = await setupForDialect(dialect);
		regaliumDb = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, role] of [
			[admin.id, "admin@example.com", Role.ADMIN],
			[priya.id, "priya@example.com", Role.SUBSCRIBER],
			[ravi.id, "ravi@example.com", Role.SUBSCRIBER],
			[outsider.id, "out@example.com", Role.SUBSCRIBER],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name: id, role, email_verified: 1 })
				.execute();
		}
		const siteDatabases = new Map<string, Kysely<Database>>();
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { machani: { url: "machani" }, regalium: { url: "regalium" } },
			adminUrl: "https://admin.example.com",
			groupLibrary: { storage: "group" },
		};
		ctx = {
			controlPlane,
			accounts: db.db,
			config: multiSite,
			deployment: {
				database: { entrypoint: "test", type: "sqlite", config: { url: "default" } },
				multiSite,
			},
			siteDatabase: async (siteId) => siteDatabases.get(siteId) ?? null,
			invalidateHosts: () => {},
		};
		machaniOrg = ok(
			await handleCreateOrg(ctx, admin, { slug: "machani", name: "Machani Group" }),
		).id;
		regaliumOrg = ok(await handleCreateOrg(ctx, admin, { slug: "regalium", name: "Regalium" })).id;
		machaniSite = ok(
			await handleCreateSite(ctx, admin, machaniOrg, {
				slug: "machani-group",
				name: "Machani Group",
				databaseRef: "machani",
				hostnames: ["machanigroup.example"],
			}),
		).id;
		regaliumSite = ok(
			await handleCreateSite(ctx, admin, regaliumOrg, {
				slug: "regalium",
				name: "Regalium",
				databaseRef: "regalium",
				hostnames: ["regalium.example"],
			}),
		).id;
		siteDatabases.set(machaniSite, machaniDb.db);
		siteDatabases.set(regaliumSite, regaliumDb.db);
		ok(
			await handleAddMember(ctx, admin, regaliumOrg, {
				email: "ravi@example.com",
				role: Role.EDITOR,
			}),
		);
		ok(
			await handleAddMember(ctx, admin, machaniOrg, {
				email: "priya@example.com",
				role: Role.AUTHOR,
			}),
		);

		directory = await mkdtemp(join(tmpdir(), "emdash-group-library-"));
		storage = createLocalStorage({ directory, baseUrl: "https://media.example.com" });
		today = "2026-12-05";
		deps = { ctx, storage, maxUploadSize: 1024 * 1024, now: () => new Date(`${today}T12:00:00Z`) };
	});

	afterEach(async () => {
		await teardownForDialect(db);
		await teardownForDialect(machaniDb);
		await teardownForDialect(regaliumDb);
		await rm(directory, { recursive: true, force: true });
	});

	async function useOnRegalium(mediaId: string, src: string) {
		const occurrences = extractMediaUsageOccurrences({
			fields: [{ slug: "hero", type: "image" }],
			data: { hero: { provider: "group", id: mediaId, src } },
		});
		const sourceKey = buildContentMediaUsageSourceKey({
			collectionSlug: "pages",
			contentId: "home",
			sourceVariant: "columns",
		});
		await new MediaUsageRepository(regaliumDb.db).replaceSource(
			{
				sourceKey,
				sourceType: "content",
				collectionSlug: "pages",
				contentId: "home",
				sourceVariant: "columns",
				locale: "en",
				translationGroup: "tg-home",
				contentSlug: "home",
				contentTitle: "Home",
				contentStatus: "published",
				contentScheduledAt: null,
				contentDeletedAt: null,
				revisionId: "rev-home",
			},
			occurrences,
		);
		return sourceKey;
	}

	it("lets only Deployment Admins and brand admins add, edit and delete", async () => {
		expect(failure(await handleGroupMediaUpload(deps, priya, png()))).toEqual({
			code: "FORBIDDEN",
			status: 403,
		});
		const item = ok(await handleGroupMediaUpload(deps, admin, png())).item;
		expect(failure(await handleGroupMediaUpdate(deps, priya, item.id, { alt: "Logo" })).code).toBe(
			"FORBIDDEN",
		);
		expect(failure(await handleGroupMediaDelete(deps, priya, item.id)).code).toBe("FORBIDDEN");
		expect(failure(await handleAddBrandAdmin(deps, priya, "priya@example.com")).code).toBe(
			"FORBIDDEN",
		);

		ok(await handleAddBrandAdmin(deps, admin, "Priya@Example.com"));
		const overview = ok(await handleGroupLibraryOverview(deps, priya));
		expect(overview).toMatchObject({ canManage: true, isDeploymentAdmin: false });
		ok(await handleGroupMediaUpdate(deps, priya, item.id, { alt: "Machani Group logo" }));

		ok(await handleRemoveBrandAdmin(deps, admin, priya.id));
		expect(failure(await handleGroupMediaUpload(deps, priya, png())).code).toBe("FORBIDDEN");
	});

	it("stores an upload in the Group library storage with its size and placeholder", async () => {
		const item = ok(
			await handleGroupMediaUpload(deps, admin, {
				...png(),
				bytes: PNG_4X4,
				orgId: machaniOrg,
				brandRole: "logo_light",
			}),
		).item;
		expect(item).toMatchObject({
			filename: "logo.png",
			mimeType: "image/png",
			width: 4,
			height: 4,
			orgId: machaniOrg,
			orgName: "Machani Group",
			brandRole: "logo_light",
		});
		expect(item.url).toBe(`https://media.example.com/${item.storageKey}`);
		expect(item.blurhash).toBeTruthy();
		expect(await storage.exists(item.storageKey)).toBe(true);
	});

	it("refuses file types the Group library doesn't accept", async () => {
		const result = await handleGroupMediaUpload(deps, admin, {
			bytes: new TextEncoder().encode("<html></html>"),
			filename: "page.html",
			mimeType: "text/html",
		});
		expect(failure(result)).toEqual({ code: "INVALID_TYPE", status: 415 });
	});

	it("shows each site only the assets its company may use", async () => {
		const open = ok(await handleGroupMediaUpload(deps, admin, png("group.png"))).item;
		const machaniOnly = ok(await handleGroupMediaUpload(deps, admin, png("machani.png"))).item;
		ok(await handleGroupMediaUpdate(deps, admin, machaniOnly.id, { allowedOrgIds: [machaniOrg] }));

		const regalium = ok(await handleGroupMediaList(deps, ravi, { siteId: regaliumSite }));
		expect(regalium.items.map((item) => item.filename)).toEqual(["group.png"]);
		expect(failure(await handleGroupMediaGet(deps, ravi, machaniOnly.id, regaliumSite)).code).toBe(
			"NOT_FOUND",
		);
		expect(ok(await handleGroupMediaGet(deps, ravi, open.id, regaliumSite)).item.id).toBe(open.id);

		const machani = ok(await handleGroupMediaList(deps, priya, { siteId: machaniSite }));
		expect(machani.items.map((item) => item.filename).toSorted()).toEqual([
			"group.png",
			"machani.png",
		]);

		expect(failure(await handleGroupMediaList(deps, outsider, { siteId: regaliumSite })).code).toBe(
			"NOT_FOUND",
		);
		expect(failure(await handleGroupMediaList(deps, ravi, {})).code).toBe("FORBIDDEN");
	});

	it("finds assets by tag, text and expired licence, and warns about expired ones", async () => {
		const logo = ok(await handleGroupMediaUpload(deps, admin, png("logo.png"))).item;
		const team = ok(await handleGroupMediaUpload(deps, admin, png("team.png"))).item;
		ok(
			await handleGroupMediaUpdate(deps, admin, logo.id, {
				tags: ["Brand", " logo "],
				credit: "Studio North",
			}),
		);
		ok(
			await handleGroupMediaUpdate(deps, admin, team.id, {
				tags: ["leadership"],
				licence: "Getty Images",
				licenceExpiresAt: "2026-11-30",
			}),
		);

		const names = async (params: Parameters<typeof handleGroupMediaList>[2]) =>
			ok(await handleGroupMediaList(deps, admin, params)).items.map((item) => item.filename);
		expect(await names({ tag: "BRAND" })).toEqual(["logo.png"]);
		expect(await names({ q: "studio" })).toEqual(["logo.png"]);
		expect(await names({ q: "leader" })).toEqual(["team.png"]);
		expect(await names({ q: "getty" })).toEqual(["team.png"]);
		expect(await names({ expired: true })).toEqual(["team.png"]);

		const picked = ok(await handleGroupMediaList(deps, ravi, { siteId: regaliumSite }));
		expect(picked.items.find((item) => item.id === team.id)?.expired).toBe(true);
		expect(picked.items.find((item) => item.id === logo.id)?.expired).toBe(false);
		expect(picked.items.find((item) => item.id === logo.id)?.tags).toEqual(["brand", "logo"]);
	});

	it("pages through the library with a cursor and a total", async () => {
		for (const name of ["a.png", "b.png", "c.png"]) {
			ok(await handleGroupMediaUpload(deps, admin, png(name)));
		}
		const first = ok(await handleGroupMediaList(deps, admin, { limit: 2 }));
		expect(first.items).toHaveLength(2);
		expect(first.totalCount).toBe(3);
		const second = ok(
			await handleGroupMediaList(deps, admin, { limit: 2, cursor: first.nextCursor }),
		);
		expect(second.items).toHaveLength(1);
		expect(second.nextCursor).toBeUndefined();
		expect(new Set([...first.items, ...second.items].map((item) => item.filename)).size).toBe(3);
	});

	it("lists where an asset is used and refuses to delete it while it is", async () => {
		const item = ok(await handleGroupMediaUpload(deps, admin, png())).item;
		const sourceKey = await useOnRegalium(item.id, item.url);

		const usage = ok(await handleGroupMediaUsage(deps, admin, item.id));
		expect(usage).toEqual({
			total: 1,
			sites: [
				{
					siteId: regaliumSite,
					siteName: "Regalium",
					entries: [{ collection: "pages", contentId: "home", title: "Home" }],
				},
			],
		});
		expect(failure(await handleGroupMediaDelete(deps, admin, item.id))).toEqual({
			code: "IN_USE",
			status: 409,
		});
		expect(await storage.exists(item.storageKey)).toBe(true);

		await new MediaUsageRepository(regaliumDb.db).deleteSource(sourceKey);
		ok(await handleGroupMediaDelete(deps, admin, item.id));
		expect(await storage.exists(item.storageKey)).toBe(false);
		expect(failure(await handleGroupMediaGet(deps, admin, item.id)).code).toBe("NOT_FOUND");
	});

	it("replaces the file behind the same URL, only with the same type", async () => {
		const item = ok(await handleGroupMediaUpload(deps, admin, png())).item;
		const replaced = ok(
			await handleGroupMediaReplace(deps, admin, item.id, png("new-logo.png")),
		).item;
		expect(replaced.url).toBe(item.url);
		expect(replaced.filename).toBe("logo.png");

		const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
		const result = await handleGroupMediaReplace(deps, admin, item.id, {
			bytes: jpeg,
			filename: "logo.jpg",
			mimeType: "image/jpeg",
		});
		expect(failure(result).code).toBe("INVALID_TYPE");
	});

	it("edits several assets at once", async () => {
		const a = ok(await handleGroupMediaUpload(deps, admin, png("a.png"))).item;
		const b = ok(await handleGroupMediaUpload(deps, admin, png("b.png"))).item;
		ok(await handleGroupMediaUpdate(deps, admin, a.id, { tags: ["old"] }));
		expect(
			ok(
				await handleGroupMediaBulkUpdate(deps, admin, {
					ids: [a.id, b.id],
					addTags: ["Campaign 2027"],
					removeTags: ["old"],
					licence: "Royalty-free",
					orgId: regaliumOrg,
				}),
			).updated,
		).toBe(2);
		for (const id of [a.id, b.id]) {
			const item = ok(await handleGroupMediaGet(deps, admin, id)).item;
			expect(item).toMatchObject({
				tags: ["campaign 2027"],
				licence: "Royalty-free",
				orgId: regaliumOrg,
			});
		}
	});

	it("keeps a brand kit per company, readable by that company's people", async () => {
		const logo = ok(
			await handleGroupMediaUpload(deps, admin, {
				...png(),
				orgId: regaliumOrg,
				brandRole: "logo_dark",
			}),
		).item;
		const kit = ok(
			await handleSaveBrandKit(deps, admin, regaliumOrg, {
				colours: [{ name: "Primary", value: "#1A2B3C" }],
				fonts: [{ name: "Headings", value: "Playfair Display, serif" }],
			}),
		);
		expect(kit).toMatchObject({
			orgName: "Regalium",
			colours: [{ name: "Primary", value: "#1A2B3C" }],
			fonts: [{ name: "Headings", value: "Playfair Display, serif" }],
		});
		expect(kit.assets.map((asset) => asset.id)).toEqual([logo.id]);

		expect(ok(await handleGetBrandKit(deps, ravi, regaliumOrg)).colours).toHaveLength(1);
		expect(failure(await handleGetBrandKit(deps, priya, regaliumOrg)).code).toBe("NOT_FOUND");
		expect(
			failure(await handleSaveBrandKit(deps, ravi, regaliumOrg, { colours: [], fonts: [] })).code,
		).toBe("FORBIDDEN");
	});

	it("refuses uploads when the deployment has no Group library storage", async () => {
		const result = await handleGroupMediaUpload({ ...deps, storage: null }, admin, png());
		expect(failure(result)).toEqual({ code: "NOT_CONFIGURED", status: 501 });
	});
});
