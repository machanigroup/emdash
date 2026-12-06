import { randomUUID } from "node:crypto";

import { SqliteDialect } from "kysely";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NodeSqliteCompatDatabase as Database } from "#node-sqlite";

import { EmDashRuntime, type RuntimeDependencies } from "../../../src/emdash-runtime.js";
import { disableRuntimePlugin, enableRuntimePlugin } from "../../../src/plugins/lifecycle.js";
import { PluginStateRepository } from "../../../src/plugins/state.js";
import type { Storage } from "../../../src/storage/types.js";

const pluginId = "tresa-blocks";
const vehicleSpec = {
	type: "tresa.vehicle_spec",
	label: "Vehicle spec",
	category: "Tresa",
	fields: [{ type: "text_input", action_id: "model", label: "Model" }],
};

class MemoryStorage {
	files = new Map<string, Uint8Array>();
	putText(key: string, value: string) {
		this.files.set(key, new TextEncoder().encode(value));
	}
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
	async exists(key: string) {
		return this.files.has(key);
	}
	async list() {
		return { files: [] };
	}
	getPublicUrl(key: string) {
		return `memory://${key}`;
	}
}

function createDeps(
	siteId: string,
	storage: MemoryStorage,
	database = new Database(":memory:"),
): RuntimeDependencies {
	const runner = {
		isAvailable: () => true,
		isHealthy: () => true,
		load: vi.fn(async (m: { id: string; version: string }) => ({
			id: `${m.id}:${m.version}`,
			invokeHook: vi.fn(async () => undefined),
			invokeRoute: vi.fn(async () => undefined),
			terminate: vi.fn(async () => undefined),
		})),
		setEmailSend: vi.fn(),
		terminateAll: vi.fn(async () => undefined),
	};
	return {
		config: {
			database: { entrypoint: `store-blocks-${randomUUID()}`, config: {}, type: "sqlite" },
			storage: { entrypoint: `memory-${randomUUID()}`, config: {} },
		},
		siteId,
		plugins: [],
		createDialect: () => new SqliteDialect({ database }),
		createStorage: () => storage as unknown as Storage,
		sandboxEnabled: true,
		sandboxedPluginEntries: [],
		// eslint-disable-next-line typescript/no-explicit-any -- test runner stub
		createSandboxRunner: (() => runner) as any,
	};
}

function putStoreBundle(storage: MemoryStorage) {
	storage.putText(
		`store/${pluginId}/1.0.0/manifest.json`,
		JSON.stringify({
			id: pluginId,
			version: "1.0.0",
			capabilities: [],
			allowedHosts: [],
			storage: {},
			hooks: [],
			routes: [],
			admin: { company: "tresa", portableTextBlocks: [vehicleSpec] },
		}),
	);
	storage.putText(`store/${pluginId}/1.0.0/backend.js`, "export default {};");
}

describe("plugin store blocks in the runtime", () => {
	const runtimes: EmDashRuntime[] = [];
	afterEach(async () => {
		for (const runtime of runtimes.splice(0)) await runtime.shutdown();
	});

	async function site(name: string) {
		const storage = new MemoryStorage();
		const runtime = await EmDashRuntime.create(createDeps(`${name}-${randomUUID()}`, storage));
		runtimes.push(runtime);
		return { runtime, storage };
	}

	it("gives the installing site the plugin's blocks, and no other site", async () => {
		const tresa = await site("tresa");
		const azara = await site("azara");
		putStoreBundle(tresa.storage);
		await new PluginStateRepository(tresa.runtime.db).upsert(pluginId, "1.0.0", "inactive", {
			source: "store",
		});
		await expect(enableRuntimePlugin(tresa.runtime, pluginId)).resolves.toMatchObject({
			success: true,
		});

		const tresaManifest = await tresa.runtime.getManifest();
		expect(tresaManifest.plugins[pluginId]).toMatchObject({
			enabled: true,
			sandboxed: true,
			portableTextBlocks: [vehicleSpec],
		});
		expect((await azara.runtime.getManifest()).plugins[pluginId]).toBeUndefined();
	});

	it("loads a store-installed plugin's blocks on a cold start", async () => {
		const storage = new MemoryStorage();
		putStoreBundle(storage);
		const siteId = `tresa-${randomUUID()}`;
		const database = new Database(":memory:");
		const first = await EmDashRuntime.create(createDeps(siteId, storage, database));
		await new PluginStateRepository(first.db).upsert(pluginId, "1.0.0", "active", {
			source: "store",
		});
		await first.shutdown();

		const restarted = await EmDashRuntime.create(createDeps(siteId, storage, database));
		runtimes.push(restarted);
		expect((await restarted.getManifest()).plugins[pluginId]).toMatchObject({
			enabled: true,
			portableTextBlocks: [vehicleSpec],
		});
	});

	it("takes the blocks away when the site removes the plugin", async () => {
		const tresa = await site("tresa");
		putStoreBundle(tresa.storage);
		await new PluginStateRepository(tresa.runtime.db).upsert(pluginId, "1.0.0", "inactive", {
			source: "store",
		});
		await enableRuntimePlugin(tresa.runtime, pluginId);
		await expect(disableRuntimePlugin(tresa.runtime, pluginId)).resolves.toMatchObject({
			success: true,
		});
		expect(
			(await tresa.runtime.getManifest()).plugins[pluginId]?.portableTextBlocks,
		).toBeUndefined();
		expect(tresa.storage.files.has(`store/${pluginId}/1.0.0/manifest.json`)).toBe(true);
	});
});
