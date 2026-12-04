import { beforeEach, describe, expect, it, vi } from "vitest";

const { runs } = vi.hoisted(() => ({ runs: [] as (string | undefined)[] }));

vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: Object }));
vi.mock("emdash/middleware", () => ({
	withEmDashRuntime: vi.fn(
		async (fn: (runtime: unknown) => unknown, options?: { siteId?: string }) => {
			runs.push(options?.siteId);
			return fn({});
		},
	),
}));
vi.mock("emdash/internal/co-editing/site", () => ({
	createRoomSite: (
		run: (fn: (runtime: unknown) => Promise<unknown>, entry: unknown) => unknown,
	) => ({
		load: (entry: unknown) => run(async () => null, entry),
		save: (entry: unknown) => run(async () => ({ ok: true }), entry),
		saveRecovery: (entry: unknown) => run(async () => undefined, entry),
	}),
}));

import { EmDashRoomSite } from "../src/rooms/site.js";

beforeEach(() => {
	runs.length = 0;
});

describe("EmDashRoomSite", () => {
	it("runs a multi-site room's loads and saves as the room's site, and others as the default", async () => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WorkerEntrypoint is mocked without its constructor arguments
		const site = new (EmDashRoomSite as unknown as new () => EmDashRoomSite)();
		const scoped = { collection: "posts", id: "01", site: "01JSITEA0000000000000000AA" };

		await site.load(scoped);
		await site.save(scoped, { actorId: "u", data: {}, kept: false, editedBy: ["u"], rev: "r" });
		await site.saveRecovery(scoped, { data: {}, slug: null, editedBy: ["u"] });
		await site.load({ collection: "posts", id: "01" });

		expect(runs).toEqual([
			"01JSITEA0000000000000000AA",
			"01JSITEA0000000000000000AA",
			"01JSITEA0000000000000000AA",
			undefined,
		]);
	});
});
