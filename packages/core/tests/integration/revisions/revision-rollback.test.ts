/**
 * Rolling an entry back to an earlier version from the audit log, on the site
 * being managed and on another site from the shared admin. Each site runs the
 * audit-log plugin the way a site that bundles it does.
 */

import { readFileSync } from "node:fs";

import { Role } from "@emdash-cms/auth";
import { parse as parseJsonc } from "jsonc-parser";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";

import auditLog from "../../../../plugins/audit-log/src/plugin.js";
import { handleCrossSiteAudit } from "../../../src/api/handlers/multisite-ops.js";
import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import {
	handleOnSiteAsMember,
	handleRevisionRollback,
	handleRevisionRollbackPreview,
	type SiteRunner,
} from "../../../src/api/handlers/revision-rollback.js";
import type { EmDashConfig, PluginDescriptor } from "../../../src/astro/integration/runtime.js";
import type { Database } from "../../../src/database/types.js";
import { waitForDeferredTasks } from "../../../src/deferred-tasks.js";
import { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import { adaptSandboxEntry } from "../../../src/plugins/adapt-sandbox-entry.js";
import { PluginContextFactory } from "../../../src/plugins/context.js";
import { createHookPipeline } from "../../../src/plugins/hooks.js";
import type { ResolvedPlugin } from "../../../src/plugins/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	setupForDialectWithCollections,
	teardownForDialect,
} from "../../utils/test-db.js";

const MANIFEST_URL = new URL("../../../../plugins/audit-log/emdash-plugin.jsonc", import.meta.url);

const deploymentAdmin: MultiSiteActor = { id: "user-deploy", role: Role.ADMIN };
const siteAdmin: MultiSiteActor = { id: "user-asha", role: Role.SUBSCRIBER };
const editor: MultiSiteActor = { id: "user-ravi", role: Role.SUBSCRIBER };
const outsider: MultiSiteActor = { id: "user-out", role: Role.SUBSCRIBER };

interface AuditEntry {
	action: string;
	resourceId: string;
	userId?: string;
	metadata?: Record<string, unknown>;
}

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

function loadAuditLogPlugin(): ResolvedPlugin {
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the manifest is validated by the plugin CLI; the test only reads the trust contract
	const manifest = parseJsonc(readFileSync(MANIFEST_URL, "utf8")) as {
		slug: string;
		capabilities: string[];
		allowedHosts: string[];
		storage: PluginDescriptor["storage"];
	};
	return adaptSandboxEntry(auditLog, {
		id: manifest.slug,
		version: "0.0.0-test",
		entrypoint: "@emdash-cms/plugin-audit-log/sandbox",
		format: "standard",
		capabilities: manifest.capabilities,
		allowedHosts: manifest.allowedHosts,
		storage: manifest.storage,
	});
}

function siteRuntime(db: Kysely<Database>, plugin: ResolvedPlugin): EmDashRuntime {
	const config: EmDashConfig = {};
	const hooks = createHookPipeline([plugin], { db });
	return new EmDashRuntime({
		db,
		storage: null,
		configuredPlugins: [],
		sandboxedPlugins: new Map(),
		sandboxedPluginEntries: [],
		hooks,
		enabledPlugins: new Set(),
		pluginStates: new Map(),
		config,
		mediaProviders: new Map(),
		mediaProviderEntries: [],
		cronExecutor: null,
		cronScheduler: null,
		emailPipeline: null,
		allPipelinePlugins: [plugin],
		pipelineFactoryOptions: { db },
		runtimeDeps: {
			config,
			plugins: [plugin],
			// eslint-disable-next-line typescript/no-explicit-any -- match RuntimeDependencies signature
			createDialect: (() => {
				throw new Error("createDialect not used in this test");
			}) as any,
			createStorage: null,
			sandboxEnabled: false,
			sandboxedPluginEntries: [],
			createSandboxRunner: null,
		},
		pipelineRef: { current: hooks },
	});
}

describeEachDialect("rolling back from the audit log", (dialect) => {
	let control: DialectTestContext;
	let machaniDb: DialectTestContext;
	let svasaDb: DialectTestContext;
	let ctx: MultiSiteHandlerContext;
	let plugin: ResolvedPlugin;
	let machaniSite: string;
	let svasaSite: string;
	let runtimes: Map<string, EmDashRuntime>;
	let warn: MockInstance<typeof console.warn>;
	const runOnSite: SiteRunner = async (siteId, fn) => {
		const runtime = runtimes.get(siteId);
		return runtime ? fn(runtime) : null;
	};

	async function auditEntries(db: Kysely<Database>): Promise<AuditEntry[]> {
		const context = new PluginContextFactory({ db }).createContext(plugin);
		const result = await context.storage.entries!.query({
			orderBy: { timestamp: "desc" },
			limit: 50,
		});
		// eslint-disable-next-line typescript/no-unsafe-type-assertion -- entries are written by the plugin under test
		return result.items.map((item) => item.data as AuditEntry);
	}

	/** An entry published twice, with the two published versions. */
	async function publishedTwice(runtime: EmDashRuntime) {
		const author = { id: "user-writer", role: Role.EDITOR };
		const created = ok(
			await runtime.handleContentCreate("post", { data: { title: "Launch" }, slug: "launch" }),
		);
		const id = created.item.id;
		const first = ok(await runtime.handleContentPublish("post", id, { actor: author })).item
			.liveRevisionId!;
		ok(
			await runtime.handleContentUpdate("post", id, { data: { title: "Relaunch" }, actor: author }),
		);
		const second = ok(await runtime.handleContentPublish("post", id, { actor: author })).item
			.liveRevisionId!;
		await waitForDeferredTasks();
		return { id, first, second };
	}

	beforeEach(async () => {
		warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		control = await setupForDialect(dialect);
		const controlPlane = control.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, name] of [
			[deploymentAdmin.id, "deploy@example.com", "Dee"],
			[siteAdmin.id, "asha@example.com", "Asha"],
			[editor.id, "ravi@example.com", "Ravi"],
			[outsider.id, "out@example.com", "Out"],
		] as const) {
			await control.db
				.insertInto("users")
				.values({
					id,
					email,
					name,
					role: id === deploymentAdmin.id ? Role.ADMIN : Role.SUBSCRIBER,
					email_verified: 1,
				})
				.execute();
		}
		machaniDb = await setupForDialectWithCollections(dialect);
		svasaDb = await setupForDialectWithCollections(dialect);
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { machani: { url: "machani" }, svasa: { url: "svasa" } },
			adminUrl: "https://admin.example.com",
		};
		const siteDatabases = new Map<string, Kysely<Database>>();
		ctx = {
			controlPlane,
			accounts: control.db,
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
		siteDatabases.set(machaniSite, machaniDb.db);
		siteDatabases.set(svasaSite, svasaDb.db);
		ok(
			await handleAddMember(ctx, deploymentAdmin, machaniOrg, {
				email: "asha@example.com",
				role: Role.ADMIN,
			}),
		);
		ok(
			await handleAddMember(ctx, deploymentAdmin, machaniOrg, {
				email: "ravi@example.com",
				role: Role.EDITOR,
			}),
		);

		plugin = loadAuditLogPlugin();
		runtimes = new Map([
			[machaniSite, siteRuntime(machaniDb.db, plugin)],
			[svasaSite, siteRuntime(svasaDb.db, plugin)],
		]);
	});

	afterEach(async () => {
		warn.mockRestore();
		await teardownForDialect(control);
		await teardownForDialect(machaniDb);
		await teardownForDialect(svasaDb);
	});

	function rollBack(actor: MultiSiteActor, siteId: string, revisionId: string, publish = true) {
		return handleOnSiteAsMember(ctx, actor, siteId, runOnSite, (site, user) =>
			handleRevisionRollback(site, user, revisionId, { publish }),
		);
	}

	it("publishes the earlier version for a site Admin, and records the rollback", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { id, first, second } = await publishedTwice(runtime);

		const result = ok(await rollBack(siteAdmin, machaniSite, first));
		await waitForDeferredTasks();

		expect(result).toMatchObject({ collection: "post", entryId: id, published: true });
		const live = ok(await runtime.handleContentGet("post", id)).item;
		expect(live.status).toBe("published");
		expect(live.liveRevisionId).not.toBe(second);
		const liveData = ok(await runtime.handleRevisionGet(live.liveRevisionId!)).item.data;
		expect(liveData).toMatchObject({ title: "Launch" });

		const entries = await auditEntries(machaniDb.db);
		expect(entries).toContainEqual(
			expect.objectContaining({
				action: "rollback",
				resourceId: id,
				userId: siteAdmin.id,
				metadata: expect.objectContaining({
					revisionId: first,
					replacedRevisionId: second,
					published: true,
				}),
			}),
		);
		expect(entries.filter((entry) => entry.action === "publish")).toHaveLength(3);
	});

	it("restores the version as the draft when asked, leaving the live version alone", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { id, first, second } = await publishedTwice(runtime);

		ok(await rollBack(siteAdmin, machaniSite, first, false));
		await waitForDeferredTasks();

		const entry = ok(await runtime.handleContentGet("post", id)).item;
		expect(entry.liveRevisionId).toBe(second);
		expect(ok(await runtime.handleRevisionGet(entry.draftRevisionId!)).item.data).toMatchObject({
			title: "Launch",
		});
		expect(await auditEntries(machaniDb.db)).toContainEqual(
			expect.objectContaining({
				action: "rollback",
				metadata: expect.objectContaining({ revisionId: first, published: false }),
			}),
		);
	});

	it("refuses an Editor of the site before anything changes", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { id, first, second } = await publishedTwice(runtime);

		expect(await rollBack(editor, machaniSite, first)).toMatchObject({
			success: false,
			error: { code: "FORBIDDEN" },
		});
		expect(ok(await runtime.handleContentGet("post", id)).item.liveRevisionId).toBe(second);
		expect(
			await handleRevisionRollback(runtime, { id: editor.id, role: Role.EDITOR }, first, {
				publish: true,
			}),
		).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
	});

	it("answers as not found to someone who isn't a member of the site", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { first } = await publishedTwice(runtime);

		for (const siteId of [machaniSite, "no-such-site"]) {
			expect(await rollBack(outsider, siteId, first)).toMatchObject({
				success: false,
				error: { code: "NOT_FOUND" },
			});
		}
		expect(await rollBack(siteAdmin, svasaSite, first)).toMatchObject({
			success: false,
			error: { code: "NOT_FOUND" },
		});
	});

	it("lets a Deployment Admin roll back on any site, copying their account into it", async () => {
		const runtime = runtimes.get(svasaSite)!;
		const { id, first } = await publishedTwice(runtime);

		ok(await rollBack(deploymentAdmin, svasaSite, first));
		await waitForDeferredTasks();

		const live = ok(await runtime.handleContentGet("post", id)).item;
		expect(ok(await runtime.handleRevisionGet(live.liveRevisionId!)).item.data).toMatchObject({
			title: "Launch",
		});
		const account = await svasaDb.db
			.selectFrom("users")
			.select(["name", "role"])
			.where("id", "=", deploymentAdmin.id)
			.executeTakeFirst();
		expect(account).toEqual({ name: "Dee", role: Role.ADMIN });
	});

	it("describes the version, its author and what's live now", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { id, first, second } = await publishedTwice(runtime);

		const preview = ok(
			await handleOnSiteAsMember(ctx, siteAdmin, machaniSite, runOnSite, (site, user) =>
				handleRevisionRollbackPreview(site, user, first),
			),
		);
		expect(preview).toMatchObject({
			revision: { id: first, data: expect.objectContaining({ title: "Launch" }) },
			entry: { collection: "post", id, liveRevisionId: second },
			live: { revisionId: second, data: expect.objectContaining({ title: "Relaunch" }) },
			collection: { fields: expect.objectContaining({ title: expect.any(Object) }) },
		});
	});

	it("shows which rows can be rolled back in the cross-site history", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { first, second } = await publishedTwice(runtime);
		ok(await rollBack(siteAdmin, machaniSite, first));
		await waitForDeferredTasks();
		await machaniDb.db.deleteFrom("revisions").where("id", "=", second).execute();

		const history = ok(
			await handleCrossSiteAudit(ctx, deploymentAdmin, { siteId: machaniSite, limit: 50 }),
		);
		const rows = history.items.filter((item) => item.resourceType === "content");
		expect(rows.find((row) => row.action === "rollback")).toMatchObject({
			revisionId: first,
			replacedRevisionId: second,
			versionAvailable: false,
		});
		const publishes = rows.filter((row) => row.action === "publish");
		expect(publishes.find((row) => row.revisionId === first)?.versionAvailable).toBe(true);
		expect(publishes.find((row) => row.revisionId === second)?.versionAvailable).toBe(false);
	});

	it("offers Roll back on the site's audit log page to Admins only", async () => {
		const runtime = runtimes.get(machaniSite)!;
		const { first, second } = await publishedTwice(runtime);
		await machaniDb.db.deleteFrom("revisions").where("id", "=", first).execute();
		const context = new PluginContextFactory({ db: machaniDb.db }).createContext(plugin);
		const call = async (role: number, input: Record<string, unknown>) =>
			(await auditLog.routes.admin.handler(
				{
					input,
					request: { url: "https://machani.example/", method: "POST", headers: {} },
					requestMeta: { ip: null, userAgent: null, referer: null, geo: null },
					user: { id: "user-x", email: "x@example.com", name: null, role, createdAt: "" },
				} as never,
				context as never,
			)) as {
				blocks: Array<Record<string, unknown>>;
				panel?: { blocks: Array<{ type: string; elements?: unknown[] }> };
			};
		// Roll back lives in each change's details panel: open every change and collect its links.
		const rollbackLinks = async (role: number) => {
			const history = await call(role, { type: "page_load", page: "/history" });
			const table = history.blocks.find((block) => block.type === "table") as {
				columns: Array<{ key: string }>;
				rows: Array<{ id: string }>;
			};
			expect(table.columns.map((column) => column.key)).not.toContain("rollback");
			expect(table.rows.length).toBeGreaterThan(0);
			const links: Array<{
				label: string;
				target: { revision?: string; rollback?: boolean };
				disabledReason?: string;
			}> = [];
			for (const row of table.rows) {
				const opened = await call(role, {
					type: "block_action",
					action_id: "open-entry",
					value: { id: row.id },
				});
				expect(opened.panel).toBeDefined();
				for (const block of opened.panel!.blocks) {
					if (block.type !== "actions") continue;
					for (const element of block.elements as typeof links) {
						if (element.target?.rollback || element.label.startsWith("Roll back")) {
							links.push(element);
						}
					}
				}
			}
			return links;
		};

		expect(await rollbackLinks(Role.EDITOR)).toEqual([]);

		const links = await rollbackLinks(Role.ADMIN);
		expect(links).toContainEqual(
			expect.objectContaining({
				target: expect.objectContaining({ revision: second, rollback: true }),
			}),
		);
		const removed = links.find((link) => link.target.revision === first);
		expect(removed?.disabledReason).toBe(
			"This version was removed before published versions were kept",
		);
		expect(links.find((link) => link.target.revision === second)?.disabledReason).toBeUndefined();
	});
});
