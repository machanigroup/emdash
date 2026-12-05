import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bundlePlugin } from "../src/api.js";

const vehicleSpec = {
	type: "tresa.vehicle_spec",
	label: "Vehicle spec",
	category: "Tresa",
	fields: [
		{ type: "text_input", action_id: "model", label: "Model" },
		{ type: "number_input", action_id: "range_km", label: "Range (km)" },
	],
};

describe("bundlePlugin with admin.portableTextBlocks", () => {
	let outDir: string;
	let pluginDir: string;
	const originalCwd = process.cwd();

	beforeEach(async () => {
		outDir = await mkdtemp(join(tmpdir(), "emdash-blocks-out-"));
	});

	afterEach(async () => {
		process.chdir(originalCwd);
		await rm(outDir, { recursive: true, force: true });
		if (pluginDir) await rm(pluginDir, { recursive: true, force: true });
	});

	it("writes the declared blocks into the bundle's manifest.json", async () => {
		pluginDir = await createFixture([vehicleSpec]);
		process.chdir(pluginDir);

		const result = await bundlePlugin({ dir: pluginDir, outDir: join(pluginDir, "dist") });

		expect(result.manifest.admin.portableTextBlocks).toEqual([vehicleSpec]);
		const written = JSON.parse(await readFile(join(pluginDir, "dist", "manifest.json"), "utf-8"));
		expect(written.admin.portableTextBlocks).toEqual([vehicleSpec]);
		expect(result.warnings.join("\n")).not.toContain("portableTextBlocks");
	});

	it("fails the bundle when a block isn't namespaced", async () => {
		pluginDir = await createFixture([{ ...vehicleSpec, type: "vehicle_spec" }]);
		process.chdir(pluginDir);

		await expect(bundlePlugin({ dir: pluginDir, outDir, validateOnly: true })).rejects.toThrow(
			/<company>\.<block>/,
		);
	});

	it("fails the bundle when a block's prefix isn't the plugin's company", async () => {
		pluginDir = await createFixture([vehicleSpec], "azara");
		process.chdir(pluginDir);

		await expect(bundlePlugin({ dir: pluginDir, outDir, validateOnly: true })).rejects.toThrow(
			/must start with the plugin's company, "azara\."/,
		);
	});

	it("fails the bundle when a plugin with blocks doesn't declare its company", async () => {
		pluginDir = await createFixture([vehicleSpec], null);
		process.chdir(pluginDir);

		await expect(bundlePlugin({ dir: pluginDir, outDir, validateOnly: true })).rejects.toThrow(
			/company/,
		);
	});

	it("fails the bundle when a block carries code", async () => {
		pluginDir = await createFixture([{ ...vehicleSpec, component: "./VehicleSpec.tsx" }]);
		process.chdir(pluginDir);

		await expect(bundlePlugin({ dir: pluginDir, outDir, validateOnly: true })).rejects.toThrow();
	});
});

async function createFixture(
	portableTextBlocks: unknown[],
	company: string | null = "tresa",
): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "emdash-blocks-plugin-"));
	await mkdir(join(dir, "src"), { recursive: true });
	await writeFile(
		join(dir, "emdash-plugin.jsonc"),
		JSON.stringify({
			slug: "tresa-blocks",
			publisher: "fixture.example.com",
			license: "MIT",
			author: { name: "Test Author" },
			security: { email: "security@example.com" },
			capabilities: [],
			admin: { ...(company ? { company } : {}), portableTextBlocks },
		}),
	);
	await writeFile(
		join(dir, "package.json"),
		JSON.stringify({ name: "tresa-blocks", version: "1.0.0", private: true, type: "module" }),
	);
	await writeFile(join(dir, "src", "plugin.ts"), "export default {};\n");
	return dir;
}
