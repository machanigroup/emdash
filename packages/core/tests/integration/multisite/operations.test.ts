import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Role } from "@emdash-cms/auth";
import { sql, type Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handleMediaListCsv } from "../../../src/api/handlers/media-export.js";
import {
	auditCsv,
	handleCrossSiteAudit,
	handleSiteHealth,
	type CrossSiteAuditEntry,
	type CrossSiteAuditQuery,
} from "../../../src/api/handlers/multisite-ops.js";
import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	handleListOrgs,
	handleUpdateSite,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { MediaRepository } from "../../../src/database/repositories/media.js";
import { PluginStorageRepository } from "../../../src/database/repositories/plugin-storage.js";
import type { Database } from "../../../src/database/types.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { createStorage as createLocalStorage } from "../../../src/storage/local.js";
import type { Storage } from "../../../src/storage/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	setupForDialectWithCollections,
	teardownForDialect,
} from "../../utils/test-db.js";

const admin: MultiSiteActor = { id: "user-admin", role: Role.ADMIN };
const priya: MultiSiteActor = { id: "user-priya", role: Role.SUBSCRIBER };

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

const NOW = new Date("2026-11-28T12:00:00.000Z");

function auditEntries(db: Kysely<Database>) {
	return new PluginStorageRepository(db, "audit-log", "entries", [
		"timestamp",
		"action",
		"resourceType",
		"collection",
	]);
}

describeEachDialect("multi-site operations", (dialect) => {
	let db: DialectTestContext;
	let machaniDb: DialectTestContext;
	let svasaDb: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let machaniOrg: string;
	let machaniSite: string;
	let svasaSite: string;
	let siteDatabases: Map<string, Kysely<Database>>;
	let mediaDirectory: string;
	let machaniStorage: Storage;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, name] of [
			[admin.id, "admin@example.com", "Asha Admin"],
			[priya.id, "priya@example.com", "Priya"],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name, role: id === admin.id ? 50 : 10, email_verified: 1 })
				.execute();
		}
		machaniDb = await setupForDialectWithCollections(dialect);
		svasaDb = await setupForDialectWithCollections(dialect);
		siteDatabases = new Map();
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { machani: { url: "machani" }, svasa: { url: "svasa" } },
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
			siteDatabase: async (siteId) => siteDatabases.get(siteId) ?? null,
			invalidateHosts: () => {},
		};
		machaniOrg = ok(await handleCreateOrg(ctx, admin, { slug: "machani", name: "Machani" })).id;
		const svasaOrg = ok(await handleCreateOrg(ctx, admin, { slug: "svasa", name: "Svasa" })).id;
		machaniSite = ok(
			await handleCreateSite(ctx, admin, machaniOrg, {
				slug: "machani-group",
				name: "Machani Group",
				databaseRef: "machani",
				hostnames: ["machani.example"],
			}),
		).id;
		svasaSite = ok(
			await handleCreateSite(ctx, admin, svasaOrg, {
				slug: "svasa-life",
				name: "Svasa Life",
				databaseRef: "svasa",
				hostnames: ["svasa.example"],
			}),
		).id;
		siteDatabases.set(machaniSite, machaniDb.db);
		siteDatabases.set(svasaSite, svasaDb.db);
		ok(
			await handleAddMember(ctx, admin, machaniOrg, {
				email: "priya@example.com",
				role: Role.ADMIN,
			}),
		);

		mediaDirectory = await mkdtemp(join(tmpdir(), "emdash-ops-"));
		machaniStorage = createLocalStorage({
			directory: mediaDirectory,
			baseUrl: "/_emdash/api/media/file",
		});
	});

	afterEach(async () => {
		await teardownForDialect(db);
		await teardownForDialect(machaniDb);
		await teardownForDialect(svasaDb);
		await rm(mediaDirectory, { recursive: true, force: true });
	});

	describe("site health", () => {
		const deps = () => ({
			siteStorage: async (siteId: string) => (siteId === machaniSite ? machaniStorage : null),
			now: NOW,
		});

		it("is only for Deployment Admins, who are told they can open it", async () => {
			expect(await handleSiteHealth(ctx, priya, deps())).toMatchObject({
				success: false,
				error: { code: "FORBIDDEN" },
			});
			expect(ok(await handleListOrgs(ctx, admin)).canMonitor).toBe(true);
			expect(ok(await handleListOrgs(ctx, priya)).canMonitor).toBe(false);
		});

		it("reports each site's last publish, webhook, backup, media and scheduled publishing", async () => {
			const content = new ContentRepository(machaniDb.db);
			await content.create({
				type: "post",
				slug: "older",
				data: { title: "Older" },
				status: "published",
				publishedAt: "2026-11-20T09:00:00.000Z",
			});
			const newest = await content.create({
				type: "page",
				slug: "about",
				data: { title: "About" },
				status: "published",
				publishedAt: "2026-11-27T09:00:00.000Z",
			});
			const upcoming = await content.create({
				type: "post",
				slug: "soon",
				data: { title: "Soon" },
			});
			const missed = await content.create({
				type: "post",
				slug: "missed",
				data: { title: "Missed" },
			});
			await sql`UPDATE ec_post SET scheduled_at = ${"2026-12-01T09:00:00.000Z"} WHERE id = ${upcoming.id}`.execute(
				machaniDb.db,
			);
			await sql`UPDATE ec_post SET scheduled_at = ${"2026-11-28T08:00:00.000Z"} WHERE id = ${missed.id}`.execute(
				machaniDb.db,
			);

			const deliveries = new PluginStorageRepository(
				machaniDb.db,
				"webhook-notifier",
				"deliveries",
				["timestamp", "webhookUrl", "status"],
			);
			await deliveries.put("d1", {
				timestamp: "2026-11-27T09:00:01.000Z",
				webhookUrl: "https://hooks.example/build",
				event: "content:publish",
				resourceId: newest.id,
				status: "failed",
				httpStatus: 502,
				durationMs: 10,
			});
			await deliveries.put("d0", {
				timestamp: "2026-11-20T09:00:01.000Z",
				webhookUrl: "https://hooks.example/build",
				event: "content:publish",
				resourceId: "x",
				status: "success",
				httpStatus: 200,
				durationMs: 10,
			});

			const media = new MediaRepository(machaniDb.db);
			await media.create({
				filename: "logo.png",
				mimeType: "image/png",
				storageKey: "logo-key.png",
			});
			const body = new Uint8Array([1, 2, 3]);
			for (const key of ["logo-key.png", "stray-one.jpg", "stray-two.pdf"]) {
				await machaniStorage.upload({ key, body, contentType: "application/octet-stream" });
			}
			await machaniStorage.upload({
				key: "backups/emdash-backup-2026-11-27T01-00-00-0a1b2c3d.json",
				body,
				contentType: "application/json",
			});

			const { items } = ok(await handleSiteHealth(ctx, admin, deps()));
			const machani = items.find((item) => item.siteId === machaniSite)!;
			expect(machani).toMatchObject({
				siteName: "Machani Group",
				orgName: "Machani",
				status: "active",
				database: { reachable: true },
				lastPublish: { at: "2026-11-27T09:00:00.000Z", collection: "page", id: newest.id },
				lastWebhook: { status: "failed", httpStatus: 502, event: "content:publish" },
				backup: { scheduled: false },
				media: { count: 1, unregisteredFiles: 2, scanComplete: true },
				scheduled: { upcoming: 1, overdue: 1, rejected: 0 },
			});
			expect(machani.backup?.lastAt).toEqual(expect.any(String));

			const svasa = items.find((item) => item.siteId === svasaSite)!;
			expect(svasa).toMatchObject({
				database: { reachable: true },
				lastPublish: null,
				lastWebhook: null,
				backup: { lastAt: null },
				media: { count: 0, unregisteredFiles: null, scanComplete: false },
				scheduled: { upcoming: 0, overdue: 0 },
			});
		});

		it("reports a disabled site, and a site whose database can't be reached", async () => {
			ok(await handleUpdateSite(ctx, admin, svasaSite, { status: "disabled" }));
			ctx.siteDatabase = async (siteId) => {
				if (siteId === machaniSite) throw new Error("connection refused");
				return siteDatabases.get(siteId) ?? null;
			};
			const { items } = ok(await handleSiteHealth(ctx, admin, deps()));
			expect(items.find((item) => item.siteId === svasaSite)).toMatchObject({
				status: "disabled",
				database: { reachable: false },
			});
			expect(items.find((item) => item.siteId === machaniSite)).toMatchObject({
				status: "active",
				database: { reachable: false, latencyMs: null },
				lastPublish: null,
				media: null,
			});
		});
	});

	describe("audit history across sites", () => {
		beforeEach(async () => {
			const machani = auditEntries(machaniDb.db);
			const svasa = auditEntries(svasaDb.db);
			await machani.put("m1", {
				timestamp: "2026-11-01T10:00:00.000Z",
				action: "create",
				collection: "post",
				resourceId: "p1",
				resourceType: "content",
				userId: priya.id,
				metadata: { title: "=Launch" },
			});
			await machani.put("m2", {
				timestamp: "2026-11-03T10:00:00.000Z",
				action: "publish",
				collection: "post",
				resourceId: "p1",
				resourceType: "content",
				userId: admin.id,
				metadata: { title: "Launch, day one" },
			});
			await machani.put("m3", {
				timestamp: "2026-11-05T10:00:00.000Z",
				action: "media:upload",
				resourceId: "media1",
				resourceType: "media",
			});
			await svasa.put("s1", {
				timestamp: "2026-11-02T10:00:00.000Z",
				action: "update",
				collection: "page",
				resourceId: "pg1",
				resourceType: "content",
				userId: admin.id,
				metadata: { title: "Villas" },
			});
			await svasa.put("s2", {
				timestamp: "2026-11-04T10:00:00.000Z",
				action: "publish",
				collection: "post",
				resourceId: "sp1",
				resourceType: "content",
				userId: admin.id,
			});
		});

		const list = async (query: Partial<CrossSiteAuditQuery> = {}) =>
			ok(await handleCrossSiteAudit(ctx, admin, { limit: 100, ...query }));
		const keys = (items: CrossSiteAuditEntry[]) => items.map((item) => item.key.split(":")[1]);

		it("is only for Deployment Admins", async () => {
			expect(await handleCrossSiteAudit(ctx, priya, { limit: 10 })).toMatchObject({
				success: false,
				error: { code: "FORBIDDEN" },
			});
		});

		it("merges every site's log newest first, with site, organization and user names", async () => {
			const { items, nextCursor } = await list();
			expect(keys(items)).toEqual(["m3", "s2", "m2", "s1", "m1"]);
			expect(nextCursor).toBeUndefined();
			expect(items[1]).toMatchObject({
				siteName: "Svasa Life",
				orgName: "Svasa",
				action: "publish",
				collection: "post",
				userName: "Asha Admin",
			});
			expect(items[0]).toMatchObject({ userId: null, userName: null, collection: null });
		});

		it("filters by organization, site, user, collection, action and date", async () => {
			expect(keys((await list({ orgId: machaniOrg })).items)).toEqual(["m3", "m2", "m1"]);
			expect(keys((await list({ siteId: svasaSite })).items)).toEqual(["s2", "s1"]);
			expect(keys((await list({ userId: priya.id })).items)).toEqual(["m1"]);
			expect(keys((await list({ collection: "post" })).items)).toEqual(["s2", "m2", "m1"]);
			expect(keys((await list({ action: "publish" })).items)).toEqual(["s2", "m2"]);
			expect(
				keys(
					(
						await list({
							from: "2026-11-02T00:00:00.000Z",
							to: "2026-11-04T10:00:00.000Z",
						})
					).items,
				),
			).toEqual(["m2", "s1"]);
		});

		it("pages through the merged history without repeating or skipping entries", async () => {
			const seen: string[] = [];
			let cursor: string | undefined;
			for (let page = 0; page < 5; page++) {
				const result = await list({ limit: 2, cursor });
				seen.push(...keys(result.items));
				cursor = result.nextCursor;
				if (!cursor) break;
			}
			expect(seen).toEqual(["m3", "s2", "m2", "s1", "m1"]);
		});

		it("rejects a cursor it didn't issue", async () => {
			expect(await handleCrossSiteAudit(ctx, admin, { limit: 10, cursor: "nope" })).toMatchObject({
				success: false,
				error: { code: "INVALID_CURSOR" },
			});
		});

		it("exports CSV that spreadsheets read as text", async () => {
			const csv = auditCsv((await list({ siteId: machaniSite, collection: "post" })).items);
			const lines = csv
				.replace(/^\u{FEFF}/u, "")
				.trimEnd()
				.split("\r\n");
			expect(lines[0]).toBe(
				"timestamp,organization,site,user,user_id,action,collection,entry,resource_type,resource_id",
			);
			expect(lines[1]).toBe(
				`2026-11-03T10:00:00.000Z,Machani,Machani Group,Asha Admin,${admin.id},publish,post,"Launch, day one",content,p1`,
			);
			expect(lines[2]).toContain(",'=Launch,");
		});
	});

	describe("media list export", () => {
		it("lists every media item with its absolute URL", async () => {
			const media = new MediaRepository(machaniDb.db);
			await media.create({
				filename: "logo.png",
				mimeType: "image/png",
				storageKey: "logo-key.png",
				width: 200,
				height: 100,
				alt: "Machani logo",
			});
			await media.create({
				filename: "brochure.pdf",
				mimeType: "application/pdf",
				storageKey: "b.pdf",
			});
			const result = ok(
				await handleMediaListCsv(machaniDb.db, (key) => `https://machani.example/media/${key}`),
			);
			expect(result.count).toBe(2);
			const lines = result.csv.trimEnd().split("\r\n");
			expect(lines).toHaveLength(3);
			expect(lines[0]).toContain("id,filename,url,mime_type");
			const logo = lines.find((line) => line.includes("logo.png"))!;
			expect(logo).toContain(",https://machani.example/media/logo-key.png,image/png,");
			expect(logo).toContain(",200,100,Machani logo,");
		});
	});
});
