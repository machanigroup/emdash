import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	handleGetOrg,
	handleUpdateSite,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { siteMediaUrlResolver } from "../../../src/api/handlers/shared-media.js";
import { handleSetSiteLogo, handleUploadSiteLogo } from "../../../src/api/handlers/site-logo.js";
import { MediaRepository } from "../../../src/database/repositories/media.js";
import { OptionsRepository } from "../../../src/database/repositories/options.js";
import { getI18nConfig, setI18nConfig, type I18nConfig } from "../../../src/i18n/config.js";
import { SiteHostResolver } from "../../../src/multisite/hosts.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import * as siteLocalesMigration from "../../../src/multisite/migrations/003_site_locales.js";
import { getSite } from "../../../src/multisite/repository.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { createStorage as createLocalStorage } from "../../../src/storage/local.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

const admin: MultiSiteActor = { id: "user-admin", role: Role.ADMIN };
const priya: MultiSiteActor = { id: "user-priya", role: Role.SUBSCRIBER };

const DEPLOYMENT_I18N: I18nConfig = { defaultLocale: "en", locales: ["en", "hi", "te"] };
const PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
	),
	(char) => char.charCodeAt(0),
);

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

describeEachDialect("multi-site site settings", (dialect) => {
	let db: DialectTestContext;
	let siteDb: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let siteId: string;
	let mediaDir: string;
	let previousI18n: I18nConfig | null;

	const mediaUrls = async () =>
		siteMediaUrlResolver(
			{
				siteUrl: "https://a.example",
				storage: {
					entrypoint: "local",
					config: { directory: mediaDir, baseUrl: "/_emdash/api/media/file" },
				},
			},
			createLocalStorage,
		);

	beforeEach(async () => {
		previousI18n = getI18nConfig();
		setI18nConfig(DEPLOYMENT_I18N);
		mediaDir = await mkdtemp(join(tmpdir(), "emdash-site-logo-"));
		db = await setupForDialect(dialect);
		siteDb = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email] of [
			[admin.id, "admin@example.com"],
			[priya.id, "priya@example.com"],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name: id, role: 10, email_verified: 1 })
				.execute();
		}
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { "brand-a": { url: "a" }, "brand-b": { url: "b" } },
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
			siteDatabase: async () => siteDb.db,
			invalidateHosts: () => {},
		};
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "acme", name: "Acme" })).id;
		ok(await handleAddMember(ctx, admin, orgId, { email: "priya@example.com", role: Role.ADMIN }));
		siteId = ok(
			await handleCreateSite(ctx, admin, orgId, {
				slug: "brand-a",
				name: "Brand A",
				databaseRef: "brand-a",
				hostnames: ["a.example"],
			}),
		).id;
	});

	afterEach(async () => {
		setI18nConfig(previousI18n);
		await teardownForDialect(db);
		await teardownForDialect(siteDb);
		await rm(mediaDir, { recursive: true, force: true });
	});

	it("adds the locales column again without failing", async () => {
		await siteLocalesMigration.up(controlPlane as unknown as Kysely<unknown>);
		expect((await getSite(controlPlane, siteId))?.locales).toBeNull();
	});

	it("saves a site's content languages in the deployment's order", async () => {
		ok(await handleUpdateSite(ctx, admin, siteId, { locales: ["HI", "en"] }));
		expect((await getSite(controlPlane, siteId))?.locales).toEqual(["en", "hi"]);

		const resolver = new SiteHostResolver(controlPlane);
		expect((await resolver.resolve("a.example"))?.locales).toEqual(["en", "hi"]);

		const detail = ok(await handleGetOrg(ctx, admin, orgId));
		expect(detail.contentLocales).toEqual({ defaultLocale: "en", locales: ["en", "hi", "te"] });
		expect(detail.sites[0]?.locales).toEqual(["en", "hi"]);
	});

	it("stores every language, or null, as the deployment's languages", async () => {
		ok(await handleUpdateSite(ctx, admin, siteId, { locales: ["en"] }));
		ok(await handleUpdateSite(ctx, admin, siteId, { locales: ["te", "hi", "en"] }));
		expect((await getSite(controlPlane, siteId))?.locales).toBeNull();
		ok(await handleUpdateSite(ctx, admin, siteId, { locales: ["en"] }));
		ok(await handleUpdateSite(ctx, admin, siteId, { locales: null }));
		expect((await getSite(controlPlane, siteId))?.locales).toBeNull();
	});

	it("refuses languages the deployment lacks, dropping the default, and non-Admins", async () => {
		expect(await handleUpdateSite(ctx, admin, siteId, { locales: ["en", "fr"] })).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR" },
		});
		expect(await handleUpdateSite(ctx, admin, siteId, { locales: ["hi"] })).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR" },
		});
		expect(await handleUpdateSite(ctx, priya, siteId, { locales: ["en"] })).toMatchObject({
			success: false,
			error: { code: "FORBIDDEN" },
		});
		expect((await getSite(controlPlane, siteId))?.locales).toBeNull();
	});

	it("refuses per-site languages when the deployment has one", async () => {
		setI18nConfig(null);
		expect(await handleUpdateSite(ctx, admin, siteId, { locales: ["en"] })).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR" },
		});
		expect(ok(await handleGetOrg(ctx, admin, orgId)).contentLocales).toBeNull();
	});

	it("sets the primary hostname by order and normalizes hostnames", async () => {
		ok(
			await handleUpdateSite(ctx, admin, siteId, {
				hostnames: ["WWW.A.example.", "a.example"],
			}),
		);
		const site = await getSite(controlPlane, siteId);
		expect(site?.primaryHostname).toBe("www.a.example");
		expect(site?.hostnames.toSorted()).toEqual(["a.example", "www.a.example"]);
	});

	it("lists every invalid or taken hostname", async () => {
		ok(
			await handleCreateSite(ctx, admin, orgId, {
				slug: "brand-b",
				name: "Brand B",
				databaseRef: "brand-b",
				hostnames: ["b.example", "shop.b.example"],
			}),
		);
		expect(
			await handleUpdateSite(ctx, admin, siteId, {
				hostnames: ["a.example", "10.0.0.1", "bad_host"],
			}),
		).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR", details: { invalid: ["10.0.0.1", "bad_host"] } },
		});
		const taken = await handleUpdateSite(ctx, admin, siteId, {
			hostnames: ["a.example", "B.example", "shop.b.example"],
		});
		expect(taken).toMatchObject({ success: false, error: { code: "HOSTNAME_TAKEN" } });
		const conflicts = !taken.success ? (taken.error.details?.conflicts as unknown[]) : [];
		expect(conflicts).toHaveLength(2);
		expect(conflicts).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ hostname: "b.example", siteName: "Brand B" }),
				expect.objectContaining({ hostname: "shop.b.example", siteName: "Brand B" }),
			]),
		);
		expect(
			await handleUpdateSite(ctx, admin, siteId, { hostnames: ["admin.example.com"] }),
		).toMatchObject({ success: false, error: { code: "HOSTNAME_TAKEN" } });
		expect((await getSite(controlPlane, siteId))?.hostnames).toEqual(["a.example"]);
	});

	it("sets the logo to an image in the site's media library, and removes it", async () => {
		const image = await new MediaRepository(siteDb.db).create({
			filename: "logo.png",
			mimeType: "image/png",
			storageKey: "logo.png",
		});
		const pdf = await new MediaRepository(siteDb.db).create({
			filename: "brochure.pdf",
			mimeType: "application/pdf",
			storageKey: "brochure.pdf",
		});
		const options = new OptionsRepository(siteDb.db);

		expect(await handleSetSiteLogo(ctx, priya, siteId, image.id, { mediaUrls })).toMatchObject({
			success: false,
			error: { code: "FORBIDDEN" },
		});
		expect(await handleSetSiteLogo(ctx, admin, siteId, pdf.id, { mediaUrls })).toMatchObject({
			success: false,
			error: { code: "VALIDATION_ERROR" },
		});
		expect(await handleSetSiteLogo(ctx, admin, siteId, "missing", { mediaUrls })).toMatchObject({
			success: false,
			error: { code: "NOT_FOUND" },
		});
		expect(await options.get("site:logo")).toBeNull();

		const set = ok(await handleSetSiteLogo(ctx, admin, siteId, image.id, { mediaUrls }));
		expect(set.logo).toEqual({
			mediaId: image.id,
			url: "https://a.example/_emdash/api/media/file/logo.png",
		});
		expect(await options.get("site:logo")).toEqual({ mediaId: image.id });
		expect(ok(await handleGetOrg(ctx, admin, orgId, mediaUrls)).sites[0]?.logo?.mediaId).toBe(
			image.id,
		);

		ok(await handleSetSiteLogo(ctx, admin, siteId, null, { mediaUrls }));
		expect(await options.get("site:logo")).toBeNull();
	});

	it("uploads a logo into the site's media library", async () => {
		const storage = async () =>
			createLocalStorage({ directory: mediaDir, baseUrl: "/_emdash/api/media/file" });
		const deps = { mediaUrls, storage, maxUploadSize: 1024 * 1024 };

		expect(
			await handleUploadSiteLogo(
				ctx,
				admin,
				siteId,
				{ filename: "logo.svg", type: "image/svg+xml", bytes: new TextEncoder().encode("<svg/>") },
				deps,
			),
		).toMatchObject({ success: false, error: { code: "INVALID_TYPE" } });
		expect(
			await handleUploadSiteLogo(
				ctx,
				admin,
				siteId,
				{ filename: "logo.png", type: "image/png", bytes: PNG },
				{
					...deps,
					maxUploadSize: 10,
				},
			),
		).toMatchObject({ success: false, error: { code: "PAYLOAD_TOO_LARGE" } });

		const uploaded = ok(
			await handleUploadSiteLogo(
				ctx,
				admin,
				siteId,
				{ filename: "logo.png", type: "image/png", bytes: PNG },
				deps,
			),
		);
		const mediaId = uploaded.logo?.mediaId ?? "";
		const media = await new MediaRepository(siteDb.db).findById(mediaId);
		expect(media).toMatchObject({
			filename: "logo.png",
			mimeType: "image/png",
			width: 1,
			height: 1,
		});
		expect(new Uint8Array(await readFile(join(mediaDir, media?.storageKey ?? "")))).toEqual(PNG);
		expect(await new OptionsRepository(siteDb.db).get("site:logo")).toEqual({ mediaId });

		const again = ok(
			await handleUploadSiteLogo(
				ctx,
				admin,
				siteId,
				{ filename: "copy.png", type: "image/png", bytes: PNG },
				deps,
			),
		);
		expect(again.logo?.mediaId).toBe(mediaId);
	});
});
