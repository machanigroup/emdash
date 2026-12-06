import { gzipSync } from "node:zlib";

import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { packTar, type TarEntry } from "modern-tar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleCreateOrg,
	handleCreateSite,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import {
	type PluginStoreDeps,
	handleSiteStore,
	handleStoreAddRepo,
	handleStoreCheck,
	handleStoreInstall,
	handleStoreOverview,
	handleStoreRemove,
	handleStoreRemoveRepo,
	handleStoreRemoveToken,
	handleStoreSetApproval,
	handleStoreSetToken,
} from "../../../src/api/handlers/plugin-store.js";
import { generateEncryptionKey, parseEncryptionKeys } from "../../../src/config/secrets.js";
import type { ParsedEncryptionKey } from "../../../src/config/secrets.js";
import type { Database } from "../../../src/database/types.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { setOrgMember } from "../../../src/multisite/repository.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import type { GitHubRelease, GitHubReleasesClient } from "../../../src/plugin-store/github.js";
import type { PluginLifecycleRuntime } from "../../../src/plugins/lifecycle.js";
import { PluginStateRepository } from "../../../src/plugins/state.js";
import type { ResolvedPlugin } from "../../../src/plugins/types.js";
import type { Storage } from "../../../src/storage/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	setupForDialectWithCollections,
	teardownForDialect,
} from "../../utils/test-db.js";

const TOKEN = "github_pat_11AAAAAAA0secretvalue_abcdefghijklmnopqrstuvwxyz0123456789";
const REPO = "machanigroup/emdash-plugins";

const deploymentAdmin: MultiSiteActor = { id: "user-asha", role: Role.ADMIN };
const companyAdmin: MultiSiteActor = { id: "user-ravi", role: Role.SUBSCRIBER };
const companyEditor: MultiSiteActor = { id: "user-meera", role: Role.SUBSCRIBER };

const NOW = new Date("2026-12-04T09:00:00.000Z");
const encoder = new TextEncoder();

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

function tarFile(name: string, body: string): TarEntry {
	const bytes = encoder.encode(body);
	return { header: { name, size: bytes.byteLength, type: "file" }, body: bytes };
}

async function bundle(
	slug: string,
	version: string,
	capabilities: string[],
	admin: Record<string, unknown> = {},
	adminCode?: string,
): Promise<Uint8Array> {
	const manifest = {
		id: slug,
		version,
		capabilities,
		allowedHosts: [],
		storage: {},
		hooks: [],
		routes: [],
		admin,
	};
	return new Uint8Array(
		gzipSync(
			await packTar([
				tarFile("manifest.json", JSON.stringify(manifest)),
				tarFile("backend.js", "export default {};"),
				...(adminCode ? [tarFile("admin.js", adminCode)] : []),
			]),
		),
	);
}

/** A site's storage, kept in memory. */
class MemoryStorage {
	files = new Map<string, Uint8Array>();
	async upload(options: { key: string; body: Uint8Array }) {
		this.files.set(options.key, options.body);
		return { key: options.key, url: `memory://${options.key}`, size: options.body.byteLength };
	}
	async download(key: string) {
		const bytes = this.files.get(key);
		if (!bytes) throw new Error(`Missing ${key}`);
		return { body: new Blob([bytes]).stream(), contentType: "application/octet-stream" };
	}
	async delete(key: string) {
		this.files.delete(key);
	}
	keys() {
		return [...this.files.keys()].toSorted();
	}
}

async function sha256(bytes: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
	return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A GitHub that serves the releases a test publishes, and records the tokens it was given. */
class FakeGitHub {
	releases = new Map<string, GitHubRelease[]>();
	assets = new Map<number, Uint8Array>();
	files = new Map<string, string>();
	tokens: string[] = [];
	#nextAsset = 1;

	async publish(
		repo: string,
		slug: string,
		version: string,
		options: {
			capabilities?: string[];
			notes?: string;
			prerelease?: boolean;
			digest?: string;
			admin?: Record<string, unknown>;
			adminCode?: string;
		} = {},
	) {
		const bytes = await bundle(
			slug,
			version,
			options.capabilities ?? ["content:read"],
			options.admin,
			options.adminCode,
		);
		const id = this.#nextAsset++;
		this.assets.set(id, bytes);
		const tag = `${slug}@${version}`;
		this.files.set(
			`${repo}:plugins/${slug}/emdash-plugin.jsonc:${tag}`,
			`{\n\t// comment\n\t"slug": "${slug}",\n\t"name": "${slug} name",\n\t"description": "About ${slug}",\n}`,
		);
		const list = this.releases.get(repo) ?? [];
		list.unshift({
			tagName: tag,
			body: options.notes ?? `Changes in ${version}`,
			draft: false,
			prerelease: options.prerelease ?? false,
			publishedAt: NOW.toISOString(),
			htmlUrl: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`,
			assets: [
				{
					id,
					name: `${slug}-${version}.tar.gz`,
					size: bytes.byteLength,
					digest: options.digest ?? `sha256:${await sha256(bytes)}`,
				},
			],
		});
		this.releases.set(repo, list);
	}

	client = (token: string): GitHubReleasesClient => {
		this.tokens.push(token);
		return {
			listReleases: async (repo) => this.releases.get(repo) ?? [],
			downloadAsset: async (_repo, id) => this.assets.get(id) ?? new Uint8Array(),
			readFile: async (repo, path, ref) => this.files.get(`${repo}:${path}:${ref}`) ?? null,
		};
	};
}

function resolvedPlugin(id: string, version: string): ResolvedPlugin {
	return {
		id,
		version,
		capabilities: [],
		allowedHosts: [],
		storage: {},
		hooks: {},
		routes: {},
		admin: {},
	} as unknown as ResolvedPlugin;
}

describeEachDialect("plugin store", (dialect) => {
	let db: DialectTestContext;
	let siteDbs: DialectTestContext[];
	let ctx: MultiSiteHandlerContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let machaniSite: string;
	let svasaSite: string;
	let siteDatabases: Map<string, Kysely<Database>>;
	let github: FakeGitHub;
	let keys: ParsedEncryptionKey[];
	let clock: Date;
	let deps: PluginStoreDeps;
	let siteStorage: Map<string, MemoryStorage>;
	let storeSyncs: string[];
	const builtIn = [
		{ id: "audit-log", version: "0.3.0" },
		{ id: "webhook-notifier", version: "0.3.0" },
	];

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, role] of [
			[deploymentAdmin.id, "asha@example.com", Role.ADMIN],
			[companyAdmin.id, "ravi@example.com", Role.SUBSCRIBER],
			[companyEditor.id, "meera@example.com", Role.SUBSCRIBER],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name: email.split("@")[0], role, email_verified: 1 })
				.execute();
		}
		siteDbs = [
			await setupForDialectWithCollections(dialect),
			await setupForDialectWithCollections(dialect),
		];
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
		const machaniOrg = ok(
			await handleCreateOrg(ctx, deploymentAdmin, { slug: "machani", name: "Machani" }),
		).id;
		const svasaOrg = ok(
			await handleCreateOrg(ctx, deploymentAdmin, { slug: "svasa", name: "Svasa" }),
		).id;
		machaniSite = ok(
			await handleCreateSite(ctx, deploymentAdmin, machaniOrg, {
				slug: "machani-group",
				name: "Machani Group",
				databaseRef: "machani",
				hostnames: ["machani.example"],
			}),
		).id;
		svasaSite = ok(
			await handleCreateSite(ctx, deploymentAdmin, svasaOrg, {
				slug: "svasa-life",
				name: "Svasa Life",
				databaseRef: "svasa",
				hostnames: ["svasa.example"],
			}),
		).id;
		siteDatabases.set(machaniSite, siteDbs[0]!.db);
		siteDatabases.set(svasaSite, siteDbs[1]!.db);
		await setOrgMember(controlPlane, machaniOrg, companyAdmin.id, Role.ADMIN);
		await setOrgMember(controlPlane, machaniOrg, companyEditor.id, Role.EDITOR);

		github = new FakeGitHub();
		siteStorage = new Map([
			[machaniSite, new MemoryStorage()],
			[svasaSite, new MemoryStorage()],
		]);
		storeSyncs = [];
		keys = await parseEncryptionKeys(generateEncryptionKey());
		clock = NOW;
		deps = {
			ctx,
			builtIn,
			keys,
			github: github.client,
			now: () => clock,
			withSite: async (siteId, fn) => {
				const siteDb = siteDatabases.get(siteId);
				if (!siteDb) return null;
				const runtime: PluginLifecycleRuntime = {
					db: siteDb,
					configuredPlugins: builtIn.map(({ id, version }) => resolvedPlugin(id, version)),
					sandboxedPluginEntries: [],
					setPluginStatus: async () => {},
					syncMarketplacePlugins: async () => {},
					syncRegistryPlugins: async () => {},
					syncStorePlugins: async () => {
						storeSyncs.push(siteId);
					},
					storage: siteStorage.get(siteId) as unknown as Storage,
				};
				return fn(runtime);
			},
		};
	});

	afterEach(async () => {
		await teardownForDialect(db);
		for (const site of siteDbs) await teardownForDialect(site);
	});

	async function setUpStore() {
		await github.publish(REPO, "audit-log", "0.3.0", {
			capabilities: ["content:read", "users:read"],
		});
		await github.publish(REPO, "webhook-notifier", "0.3.0");
		ok(await handleStoreSetToken(deps, deploymentAdmin, TOKEN));
		ok(await handleStoreAddRepo(deps, deploymentAdmin, REPO));
		ok(await handleStoreCheck(deps, deploymentAdmin, null));
	}

	async function siteState(siteId: string, pluginId: string) {
		return new PluginStateRepository(siteDatabases.get(siteId)!).get(pluginId);
	}

	describe("catalog", () => {
		it("lists each plugin's newest release with its manifest, config and release notes", async () => {
			await github.publish(REPO, "audit-log", "0.2.0");
			await setUpStore();
			await github.publish(REPO, "audit-log", "0.9.0-beta.1", { prerelease: true });
			ok(await handleStoreCheck(deps, deploymentAdmin, null));

			const overview = ok(await handleStoreOverview(deps, deploymentAdmin));
			expect(overview.items.map((item) => [item.slug, item.latestVersion, item.approved])).toEqual([
				["audit-log", "0.3.0", false],
				["webhook-notifier", "0.3.0", false],
			]);
			expect(overview.items[0]).toMatchObject({
				name: "audit-log name",
				description: "About audit-log",
				capabilities: ["content:read", "users:read"],
				releaseNotes: "Changes in 0.3.0",
				availability: "built-in",
				builtInVersion: "0.3.0",
				updateNeedsCmsRelease: false,
				error: null,
			});
		});

		it("refuses a bundle that doesn't match GitHub's checksum", async () => {
			await github.publish(REPO, "audit-log", "0.3.0", { digest: `sha256:${"0".repeat(64)}` });
			ok(await handleStoreSetToken(deps, deploymentAdmin, TOKEN));
			ok(await handleStoreAddRepo(deps, deploymentAdmin, REPO));
			ok(await handleStoreCheck(deps, deploymentAdmin, null));

			const [item] = ok(await handleStoreOverview(deps, deploymentAdmin)).items;
			expect(item?.error).toMatch(/checksum/);
			expect(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true)).toMatchObject({
				success: false,
				error: { code: "VALIDATION_ERROR" },
			});
		});

		it("doesn't let a second repository replace a plugin another repository lists", async () => {
			await setUpStore();
			await github.publish("someone/else", "audit-log", "9.0.0");
			ok(await handleStoreAddRepo(deps, deploymentAdmin, "someone/else"));
			ok(await handleStoreCheck(deps, deploymentAdmin, null));
			const items = ok(await handleStoreOverview(deps, deploymentAdmin)).items;
			expect(items.find((item) => item.slug === "audit-log")).toMatchObject({
				repo: REPO,
				latestVersion: "0.3.0",
			});

			ok(await handleStoreRemoveRepo(deps, deploymentAdmin, REPO));
			expect(ok(await handleStoreOverview(deps, deploymentAdmin)).items).toEqual([]);
		});

		it("shows only approved plugins to a site's admins", async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));
			const store = ok(await handleSiteStore(deps, companyAdmin, machaniSite));
			expect(store.items.map((item) => item.slug)).toEqual(["audit-log"]);
			expect(store.canManageStore).toBe(false);
			expect(ok(await handleSiteStore(deps, deploymentAdmin, machaniSite)).canManageStore).toBe(
				true,
			);
		});
	});

	describe("updates", () => {
		it("detects a new release and says a built-in plugin needs a CMS release for it", async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));
			let [item] = ok(await handleSiteStore(deps, companyAdmin, machaniSite)).items;
			expect(item).toMatchObject({ latestVersion: "0.3.0", updateNeedsCmsRelease: false });

			await github.publish(REPO, "audit-log", "0.4.0", { notes: "Adds filters" });
			ok(await handleStoreCheck(deps, companyAdmin, machaniSite));

			[item] = ok(await handleSiteStore(deps, companyAdmin, machaniSite)).items;
			expect(item).toMatchObject({
				latestVersion: "0.4.0",
				releaseNotes: "Adds filters",
				installedVersion: "0.3.0",
				updateNeedsCmsRelease: true,
				approved: true,
			});
		});

		it("checks GitHub again by itself once the last check is six hours old", async () => {
			await setUpStore();
			await github.publish(REPO, "webhook-notifier", "0.5.0");

			clock = new Date(NOW.getTime() + 60 * 60 * 1000);
			let items = ok(await handleStoreOverview(deps, deploymentAdmin)).items;
			expect(items.find((item) => item.slug === "webhook-notifier")?.latestVersion).toBe("0.3.0");

			clock = new Date(NOW.getTime() + 7 * 60 * 60 * 1000);
			items = ok(await handleStoreOverview(deps, deploymentAdmin)).items;
			expect(items.find((item) => item.slug === "webhook-notifier")?.latestVersion).toBe("0.5.0");
		});
	});

	describe("installing per site", () => {
		it("installs and removes a plugin on one site without touching another", async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "webhook-notifier", true));

			expect(
				ok(await handleStoreRemove(deps, companyAdmin, machaniSite, "webhook-notifier")),
			).toEqual({
				installed: false,
				installedVersion: null,
			});
			expect((await siteState(machaniSite, "webhook-notifier"))?.status).toBe("inactive");
			expect(await siteState(svasaSite, "webhook-notifier")).toBeNull();

			const store = ok(await handleSiteStore(deps, companyAdmin, machaniSite));
			expect(store.items[0]).toMatchObject({ slug: "webhook-notifier", installed: false });
			const overview = ok(await handleStoreOverview(deps, deploymentAdmin));
			const bySite = Object.fromEntries(
				overview.sites.map((site) => [site.id, site.plugins["webhook-notifier"]?.installed]),
			);
			expect(bySite).toEqual({ [machaniSite]: false, [svasaSite]: true });

			ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "webhook-notifier"));
			expect((await siteState(machaniSite, "webhook-notifier"))?.status).toBe("active");
			expect(ok(await handleSiteStore(deps, companyAdmin, machaniSite)).items[0]).toMatchObject({
				installed: true,
				installedVersion: "0.3.0",
			});
		});

		it("lets the deployment admin install and remove on any site", async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));
			ok(await handleStoreRemove(deps, deploymentAdmin, svasaSite, "audit-log"));
			expect((await siteState(svasaSite, "audit-log"))?.status).toBe("inactive");
			ok(await handleStoreInstall(deps, deploymentAdmin, svasaSite, "audit-log"));
			expect((await siteState(svasaSite, "audit-log"))?.status).toBe("active");
		});

		it("records installs and removals in the audit log", async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));
			ok(await handleStoreRemove(deps, companyAdmin, machaniSite, "audit-log"));
			ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "audit-log"));
			const rows = await db.db
				.selectFrom("audit_logs")
				.select(["action", "actor_id", "resource_id", "details"])
				.where("action", "like", "plugin_store_%")
				.orderBy("timestamp")
				.execute();
			expect(rows.map((row) => row.action)).toEqual([
				"plugin_store_token_set",
				"plugin_store_repo_add",
				"plugin_store_listing_approve",
				"plugin_store_remove",
				"plugin_store_install",
			]);
			expect(rows.at(-1)).toMatchObject({ actor_id: companyAdmin.id, resource_id: "audit-log" });
			expect(JSON.parse(rows.at(-1)!.details!)).toMatchObject({
				siteId: machaniSite,
				version: "0.3.0",
				repo: REPO,
			});
		});

		it("won't install a plugin that isn't approved", async () => {
			await setUpStore();
			expect(
				await handleStoreInstall(deps, deploymentAdmin, machaniSite, "audit-log"),
			).toMatchObject({
				success: false,
				error: { code: "NOT_FOUND" },
			});
		});
	});

	describe("plugins that aren't in the CMS build", () => {
		const vehicleSpec = {
			type: "tresa.vehicle_spec",
			label: "Vehicle spec",
			category: "Tresa",
			fields: [{ type: "text_input", action_id: "model", label: "Model" }],
		};

		async function publishBlocks(options: { adminCode?: string; entry?: string } = {}) {
			await setUpStore();
			await github.publish(REPO, "tresa-blocks", "1.0.0", {
				capabilities: [],
				admin: {
					company: "tresa",
					portableTextBlocks: [vehicleSpec],
					...(options.entry ? { entry: options.entry } : {}),
				},
				adminCode: options.adminCode,
			});
			ok(await handleStoreCheck(deps, deploymentAdmin, null));
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "tresa-blocks", true));
		}

		it("installs the release bundle, with its blocks, on the one site that asked", async () => {
			await publishBlocks();
			const listed = ok(await handleSiteStore(deps, companyAdmin, machaniSite)).items.find(
				(item) => item.slug === "tresa-blocks",
			);
			expect(listed).toMatchObject({ availability: "not-in-build", installed: false });

			expect(ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"))).toEqual(
				{ installed: true, installedVersion: "1.0.0" },
			);

			expect(await siteState(machaniSite, "tresa-blocks")).toMatchObject({
				source: "store",
				status: "active",
				version: "1.0.0",
				displayName: "tresa-blocks name",
			});
			const storage = siteStorage.get(machaniSite)!;
			expect(storage.keys()).toEqual([
				"store/tresa-blocks/1.0.0/backend.js",
				"store/tresa-blocks/1.0.0/manifest.json",
			]);
			const manifest = JSON.parse(
				new TextDecoder().decode(storage.files.get("store/tresa-blocks/1.0.0/manifest.json")),
			);
			expect(manifest.admin.portableTextBlocks).toEqual([vehicleSpec]);
			expect(storeSyncs).toEqual([machaniSite]);

			expect(await siteState(svasaSite, "tresa-blocks")).toBeNull();
			expect(siteStorage.get(svasaSite)!.keys()).toEqual([]);
			const overview = ok(await handleStoreOverview(deps, deploymentAdmin));
			expect(
				Object.fromEntries(
					overview.sites.map((site) => [site.id, site.plugins["tresa-blocks"]?.installed]),
				),
			).toEqual({ [machaniSite]: true, [svasaSite]: false });
		});

		it("removes it from the site and keeps its bundle and data for a later install", async () => {
			await publishBlocks();
			ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"));

			expect(ok(await handleStoreRemove(deps, companyAdmin, machaniSite, "tresa-blocks"))).toEqual({
				installed: false,
				installedVersion: null,
			});
			expect(await siteState(machaniSite, "tresa-blocks")).toMatchObject({
				source: "store",
				status: "inactive",
			});
			expect(siteStorage.get(machaniSite)!.keys()).toHaveLength(2);

			ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"));
			expect((await siteState(machaniSite, "tresa-blocks"))?.status).toBe("active");
		});

		it("refuses a plugin with its own admin code, which only a CMS release can bring", async () => {
			await publishBlocks({ adminCode: "export default {};" });
			expect(
				await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"),
			).toMatchObject({ success: false, error: { code: "NEEDS_CMS_RELEASE" } });
			expect(await siteState(machaniSite, "tresa-blocks")).toBeNull();
			expect(siteStorage.get(machaniSite)!.keys()).toEqual([]);
		});

		it("refuses a bundle that changed since the store read it", async () => {
			await publishBlocks();
			const [assetId] = github.assets.keys().toArray().slice(-1);
			github.assets.set(assetId!, await bundle("tresa-blocks", "1.0.0", ["content:write"]));
			expect(
				await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"),
			).toMatchObject({ success: false, error: { code: "BUNDLE_CHANGED" } });
			expect(await siteState(machaniSite, "tresa-blocks")).toBeNull();
		});

		it("lists a release whose blocks aren't valid as unreadable, so it can't be installed", async () => {
			await setUpStore();
			await github.publish(REPO, "tresa-blocks", "1.0.0", {
				capabilities: [],
				admin: { company: "tresa", portableTextBlocks: [{ ...vehicleSpec, type: "vehicle_spec" }] },
			});
			ok(await handleStoreCheck(deps, deploymentAdmin, null));
			const item = ok(await handleStoreOverview(deps, deploymentAdmin)).items.find(
				(candidate) => candidate.slug === "tresa-blocks",
			);
			expect(item?.error).toBeTruthy();
			expect(
				await handleStoreSetApproval(deps, deploymentAdmin, "tresa-blocks", true),
			).toMatchObject({ success: false });
		});

		it("shows the release's permissions, routes and blocks for approval", async () => {
			await setUpStore();
			await github.publish(REPO, "tresa-blocks", "1.0.0", {
				capabilities: [],
				admin: { company: "tresa", portableTextBlocks: [vehicleSpec] },
			});
			ok(await handleStoreCheck(deps, deploymentAdmin, null));
			const item = ok(await handleStoreOverview(deps, deploymentAdmin)).items.find(
				(candidate) => candidate.slug === "tresa-blocks",
			);
			expect(item).toMatchObject({
				approved: false,
				capabilities: [],
				routes: [],
				blocks: [{ type: "tresa.vehicle_spec", label: "Vehicle spec" }],
			});
		});

		it("needs approval again for a new release, and keeps sites on the bundle they installed", async () => {
			await publishBlocks();
			ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"));

			await github.publish(REPO, "tresa-blocks", "1.1.0", {
				capabilities: ["content:write"],
				admin: { company: "tresa", portableTextBlocks: [vehicleSpec] },
			});
			ok(await handleStoreCheck(deps, deploymentAdmin, null));

			const overview = ok(await handleStoreOverview(deps, deploymentAdmin));
			expect(overview.items.find((item) => item.slug === "tresa-blocks")).toMatchObject({
				latestVersion: "1.1.0",
				approved: false,
				approvedAt: null,
				capabilities: ["content:write"],
			});
			expect(await siteState(machaniSite, "tresa-blocks")).toMatchObject({
				status: "active",
				version: "1.0.0",
			});
			expect(siteStorage.get(machaniSite)!.keys()).toEqual([
				"store/tresa-blocks/1.0.0/backend.js",
				"store/tresa-blocks/1.0.0/manifest.json",
			]);

			// The installing site still sees it, so it can be removed; other sites don't.
			expect(
				ok(await handleSiteStore(deps, companyAdmin, machaniSite)).items.find(
					(item) => item.slug === "tresa-blocks",
				),
			).toMatchObject({ approved: false, installed: true, installedVersion: "1.0.0" });
			expect(
				ok(await handleSiteStore(deps, deploymentAdmin, svasaSite)).items.some(
					(item) => item.slug === "tresa-blocks",
				),
			).toBe(false);
			expect(
				await handleStoreInstall(deps, deploymentAdmin, svasaSite, "tresa-blocks"),
			).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });

			ok(await handleStoreSetApproval(deps, deploymentAdmin, "tresa-blocks", true));
			ok(await handleStoreRemove(deps, companyAdmin, machaniSite, "tresa-blocks"));
			expect(ok(await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"))).toEqual(
				{ installed: true, installedVersion: "1.1.0" },
			);
			expect(siteStorage.get(machaniSite)!.keys()).toEqual([
				"store/tresa-blocks/1.1.0/backend.js",
				"store/tresa-blocks/1.1.0/manifest.json",
			]);
		});

		it("keeps a built-in plugin's approval across releases", async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));
			await github.publish(REPO, "audit-log", "0.4.0");
			ok(await handleStoreCheck(deps, deploymentAdmin, null));
			expect(
				ok(await handleStoreOverview(deps, deploymentAdmin)).items.find(
					(item) => item.slug === "audit-log",
				),
			).toMatchObject({ latestVersion: "0.4.0", approved: true });
		});

		it("won't take over a plugin ID the site already has from another source", async () => {
			await publishBlocks();
			await new PluginStateRepository(siteDatabases.get(machaniSite)!).upsert(
				"tresa-blocks",
				"0.9.0",
				"active",
				{ source: "marketplace", marketplaceVersion: "0.9.0" },
			);
			expect(
				await handleStoreInstall(deps, companyAdmin, machaniSite, "tresa-blocks"),
			).toMatchObject({ success: false, error: { code: "PLUGIN_ID_CONFLICT" } });
		});
	});

	describe("permissions", () => {
		beforeEach(async () => {
			await setUpStore();
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));
		});

		it("keeps a company admin to their own site", async () => {
			for (const result of [
				await handleSiteStore(deps, companyAdmin, svasaSite),
				await handleStoreInstall(deps, companyAdmin, svasaSite, "audit-log"),
				await handleStoreRemove(deps, companyAdmin, svasaSite, "audit-log"),
				await handleStoreCheck(deps, companyAdmin, svasaSite),
			]) {
				expect(result).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
			}
			expect(await siteState(svasaSite, "audit-log")).toBeNull();
		});

		it("doesn't let an editor install or remove plugins", async () => {
			for (const result of [
				await handleSiteStore(deps, companyEditor, machaniSite),
				await handleStoreInstall(deps, companyEditor, machaniSite, "audit-log"),
				await handleStoreRemove(deps, companyEditor, machaniSite, "audit-log"),
			]) {
				expect(result).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
			}
			expect(await siteState(machaniSite, "audit-log")).toBeNull();
		});

		it("keeps the token, repositories and approvals to the deployment admin", async () => {
			for (const result of [
				await handleStoreOverview(deps, companyAdmin),
				await handleStoreSetToken(deps, companyAdmin, "ghp_attackerToken"),
				await handleStoreRemoveToken(deps, companyAdmin),
				await handleStoreAddRepo(deps, companyAdmin, "attacker/repo"),
				await handleStoreRemoveRepo(deps, companyAdmin, REPO),
				await handleStoreSetApproval(deps, companyAdmin, "webhook-notifier", true),
				await handleStoreCheck(deps, companyAdmin, null),
			]) {
				expect(result).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
			}
			const overview = ok(await handleStoreOverview(deps, deploymentAdmin));
			expect(overview.repos.map((repo) => repo.repo)).toEqual([REPO]);
			expect(overview.items.find((item) => item.slug === "webhook-notifier")?.approved).toBe(false);
			expect(overview.token.updatedBy).toBe(deploymentAdmin.id);
		});

		it("doesn't treat a site role as the deployment admin role", async () => {
			const claimsAdmin: MultiSiteActor = { id: companyAdmin.id, role: Role.ADMIN };
			expect(await handleStoreOverview(deps, claimsAdmin)).toMatchObject({
				success: false,
				error: { code: "FORBIDDEN" },
			});
		});
	});

	describe("the GitHub token", () => {
		it("is never returned, stored in plain text or written to the audit log", async () => {
			const saved = await handleStoreSetToken(deps, deploymentAdmin, TOKEN);
			expect(ok(saved)).toMatchObject({ configured: true, updatedBy: deploymentAdmin.id });
			ok(await handleStoreAddRepo(deps, deploymentAdmin, REPO));
			await github.publish(REPO, "audit-log", "0.3.0");
			ok(await handleStoreCheck(deps, deploymentAdmin, null));
			ok(await handleStoreSetApproval(deps, deploymentAdmin, "audit-log", true));

			const responses = [
				saved,
				await handleStoreOverview(deps, deploymentAdmin),
				await handleSiteStore(deps, deploymentAdmin, machaniSite),
				await handleSiteStore(deps, companyAdmin, machaniSite),
				await handleStoreCheck(deps, deploymentAdmin, null),
				await handleStoreRemoveToken(deps, deploymentAdmin),
			];
			for (const response of responses) expect(JSON.stringify(response)).not.toContain(TOKEN);

			const stored = await controlPlane
				.selectFrom("_emdash_plugin_store_settings")
				.selectAll()
				.execute();
			const audit = await db.db.selectFrom("audit_logs").selectAll().execute();
			expect(JSON.stringify([stored, audit])).not.toContain(TOKEN);
			expect(JSON.stringify(stored)).not.toContain("github_pat_");
			expect(github.tokens.every((token) => token === TOKEN)).toBe(true);
			expect(github.tokens.length).toBeGreaterThan(0);
		});

		it("is stored encrypted with the deployment's key", async () => {
			ok(await handleStoreSetToken(deps, deploymentAdmin, TOKEN));
			const row = await controlPlane
				.selectFrom("_emdash_plugin_store_settings")
				.select("value")
				.where("name", "=", "github_token")
				.executeTakeFirstOrThrow();
			expect(JSON.parse(row.value)).toMatchObject({
				$emdash: expect.any(String),
				kid: keys[0]!.kid,
			});

			const otherKeys = await parseEncryptionKeys(generateEncryptionKey());
			ok(await handleStoreAddRepo(deps, deploymentAdmin, REPO));
			expect(
				await handleStoreCheck({ ...deps, keys: otherKeys }, deploymentAdmin, null),
			).toMatchObject({
				success: false,
				error: { code: "TOKEN_UNREADABLE" },
			});
		});

		it("can't be saved without an encryption key", async () => {
			expect(
				await handleStoreSetToken({ ...deps, keys: null }, deploymentAdmin, TOKEN),
			).toMatchObject({
				success: false,
				error: { code: "ENCRYPTION_KEY_MISSING" },
			});
			expect(ok(await handleStoreOverview(deps, deploymentAdmin)).token.configured).toBe(false);
		});
	});
});
