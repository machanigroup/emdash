import { EmDashStorageError } from "emdash";
import { afterEach, describe, expect, it, vi } from "vitest";

const workerEnv = vi.hoisted((): Record<string, unknown> => ({}));
vi.mock("cloudflare:workers", () => ({ env: workerEnv }));

import { r2 } from "../../src/index.js";
import { createStorage, R2Storage } from "../../src/storage/r2.js";

/** An in-memory stand-in for the R2 binding methods R2Storage calls */
function memoryBucket(initial: Record<string, string> = {}) {
	const objects = new Map<string, Uint8Array<ArrayBuffer>>(
		Object.entries(initial).map(([key, text]) => [key, new TextEncoder().encode(text)]),
	);
	const calls: string[] = [];
	const meta = (key: string, body: Uint8Array) => ({
		key,
		size: body.byteLength,
		etag: `etag-${key}`,
		uploaded: new Date(0),
		httpMetadata: { contentType: "image/png" },
	});
	const bucket = {
		async put(key: string, body: Uint8Array<ArrayBuffer>) {
			calls.push(`put ${key}`);
			objects.set(key, body);
			return meta(key, body);
		},
		async get(key: string) {
			calls.push(`get ${key}`);
			const body = objects.get(key);
			return body ? { ...meta(key, body), body: new Blob([body]).stream() } : null;
		},
		async head(key: string) {
			calls.push(`head ${key}`);
			const body = objects.get(key);
			return body ? meta(key, body) : null;
		},
		async delete(key: string) {
			calls.push(`delete ${key}`);
			objects.delete(key);
		},
		async list(options: R2ListOptions = {}) {
			calls.push(`list ${options.prefix ?? "(none)"}`);
			const keys = [...objects.keys()]
				.filter((key) => key.startsWith(options.prefix ?? ""))
				.toSorted();
			return {
				objects: keys.map((key) => meta(key, objects.get(key)!)),
				truncated: false,
			};
		},
	};
	return { bucket: bucket as unknown as R2Bucket, objects, calls };
}

async function readText(stream: ReadableStream<Uint8Array>): Promise<string> {
	return new Response(stream).text();
}

describe("R2Storage same-key upload", () => {
	it("replaces the object bytes without changing the key", async () => {
		const objects = new Map<string, Uint8Array>();
		const cacheControls: string[] = [];
		const bucket = {
			async put(key: string, body: Uint8Array, options: R2PutOptions) {
				objects.set(key, body);
				const metadata = options.httpMetadata;
				cacheControls.push(
					metadata instanceof Headers
						? (metadata.get("Cache-Control") ?? "")
						: (metadata?.cacheControl ?? ""),
				);
				return { size: body.byteLength };
			},
		} as unknown as R2Bucket;
		const storage = new R2Storage(bucket);

		await storage.upload({
			key: "hero.png",
			body: new Uint8Array([1, 2, 3]),
			contentType: "image/png",
			cacheControl: "public, max-age=0, must-revalidate",
		});
		await storage.upload({
			key: "hero.png",
			body: new Uint8Array([9, 8]),
			contentType: "image/png",
			cacheControl: "public, max-age=0, must-revalidate",
		});

		expect(objects.get("hero.png")).toEqual(new Uint8Array([9, 8]));
		expect(cacheControls).toEqual([
			"public, max-age=0, must-revalidate",
			"public, max-age=0, must-revalidate",
		]);
	});
});

describe("R2Storage ranged download", () => {
	it("describes the requested bytes when R2 doesn't report the range it read", async () => {
		const bucket = {
			async get() {
				return { body: new Blob(["789"]).stream(), size: 10, httpMetadata: {} };
			},
		} as unknown as R2Bucket;

		const result = await new R2Storage(bucket).download("clip.mp4", { range: { suffix: 3 } });

		expect(result.size).toBe(10);
		expect(result.range).toEqual({ offset: 7, length: 3 });
	});
});

describe("R2Storage keyPrefix", () => {
	it("stores, reads, lists and deletes objects inside the prefix", async () => {
		const { bucket, objects } = memoryBucket({ "regalium/logo.png": "other site" });
		const storage = new R2Storage(bucket, "https://media.example.com/machani-group/", {
			keyPrefix: "machani-group/",
		});

		const uploaded = await storage.upload({
			key: "hero.png",
			body: new TextEncoder().encode("hero"),
			contentType: "image/png",
		});

		expect([...objects.keys()].toSorted()).toEqual(["machani-group/hero.png", "regalium/logo.png"]);
		expect(uploaded.key).toBe("hero.png");
		expect(uploaded.url).toBe("https://media.example.com/machani-group/hero.png");
		expect(storage.getPublicUrl("hero.png")).toBe(
			"https://media.example.com/machani-group/hero.png",
		);

		const downloaded = await storage.download("hero.png");
		expect(await readText(downloaded.body)).toBe("hero");
		expect(await storage.exists("hero.png")).toBe(true);
		expect(await storage.exists("logo.png")).toBe(false);

		const listed = await storage.list();
		expect(listed.files.map((f) => f.key)).toEqual(["hero.png"]);

		await storage.delete("hero.png");
		expect([...objects.keys()]).toEqual(["regalium/logo.png"]);
	});

	it("lists with a prefix inside the folder and returns keys without the folder", async () => {
		const { bucket, calls } = memoryBucket({
			"svasa-life/backups/emdash-backup-1.json": "{}",
			"svasa-life/photo.jpg": "x",
			"svasa-homes/backups/emdash-backup-2.json": "{}",
		});
		const storage = new R2Storage(bucket, undefined, { keyPrefix: "svasa-life" });

		const listed = await storage.list({ prefix: "backups/" });

		expect(calls).toContain("list svasa-life/backups/");
		expect(listed.files.map((f) => f.key)).toEqual(["backups/emdash-backup-1.json"]);
	});

	it("accepts the prefix with or without slashes around it", async () => {
		for (const keyPrefix of ["site", "site/", "/site", "/site//", " site/ "]) {
			const { bucket, objects } = memoryBucket();
			await new R2Storage(bucket, undefined, { keyPrefix }).upload({
				key: "a.png",
				body: new Uint8Array([1]),
				contentType: "image/png",
			});
			expect([...objects.keys()]).toEqual(["site/a.png"]);
		}
	});

	it("keeps nested prefixes", async () => {
		const { bucket, objects } = memoryBucket();
		await new R2Storage(bucket, undefined, { keyPrefix: "group/site-a/" }).upload({
			key: "a.png",
			body: new Uint8Array([1]),
			contentType: "image/png",
		});
		expect([...objects.keys()]).toEqual(["group/site-a/a.png"]);
	});

	it.each([
		"../regalium/logo.png",
		"photos/../../regalium/logo.png",
		"./hero.png",
		"%2e%2e/regalium/logo.png",
		"..\\regalium\\logo.png",
		"/hero.png",
		"",
	])("refuses the key %j, which could leave the prefix", async (key) => {
		const { bucket, calls } = memoryBucket({ "regalium/logo.png": "other site" });
		const storage = new R2Storage(bucket, undefined, { keyPrefix: "machani-group/" });
		const body = new Uint8Array([1]);

		const failures = await Promise.allSettled([
			storage.upload({ key, body, contentType: "image/png" }),
			storage.download(key),
			storage.exists(key),
			storage.delete(key),
		]);

		for (const failure of failures) {
			expect(failure.status).toBe("rejected");
			const reason = (failure as PromiseRejectedResult).reason;
			expect(reason).toBeInstanceOf(EmDashStorageError);
			expect((reason as EmDashStorageError).code).toBe("INVALID_KEY");
		}
		expect(calls).toEqual([]);
	});

	it.each(["../other", "a/../b", "a//b", "..", "a\\b"])("rejects the prefix %j", (keyPrefix) => {
		const { bucket } = memoryBucket();
		expect(() => new R2Storage(bucket, undefined, { keyPrefix })).toThrow(/Invalid R2 keyPrefix/);
	});
});

describe("R2Storage without keyPrefix", () => {
	it("uses keys as they are, at the bucket root", async () => {
		const { bucket, objects, calls } = memoryBucket({ "logo.png": "root" });
		const storage = new R2Storage(bucket, "https://media.example.com");

		await storage.upload({ key: "hero.png", body: new Uint8Array([1]), contentType: "image/png" });
		await storage.upload({
			key: "../odd.png",
			body: new Uint8Array([1]),
			contentType: "image/png",
		});
		const listed = await storage.list();

		expect([...objects.keys()].toSorted()).toEqual(["../odd.png", "hero.png", "logo.png"]);
		expect(listed.files.map((f) => f.key)).toEqual(["../odd.png", "hero.png", "logo.png"]);
		expect(calls).toContain("list (none)");
		expect(storage.getPublicUrl("hero.png")).toBe("https://media.example.com/hero.png");
	});

	it("treats an empty prefix as no prefix", async () => {
		const { bucket, objects } = memoryBucket();
		await new R2Storage(bucket, undefined, { keyPrefix: "" }).upload({
			key: "hero.png",
			body: new Uint8Array([1]),
			contentType: "image/png",
		});
		expect([...objects.keys()]).toEqual(["hero.png"]);
	});
});

describe("r2() and createStorage keyPrefix", () => {
	afterEach(() => {
		for (const key of Object.keys(workerEnv)) delete workerEnv[key];
	});

	it("leaves the descriptor unchanged when no prefix is given", () => {
		expect(r2({ binding: "MEDIA", publicUrl: "https://media.example.com" }).config).toEqual({
			binding: "MEDIA",
			publicUrl: "https://media.example.com",
		});
	});

	it("passes a normalized prefix in the descriptor", () => {
		expect(r2({ binding: "MEDIA", keyPrefix: "/xarpie" }).config).toEqual({
			binding: "MEDIA",
			publicUrl: undefined,
			keyPrefix: "xarpie/",
		});
	});

	it("trims long runs of slashes around a prefix in linear time", () => {
		const slashes = "/".repeat(100_000);
		expect(r2({ binding: "MEDIA", keyPrefix: `${slashes}xarpie${slashes}` }).config).toEqual({
			binding: "MEDIA",
			publicUrl: undefined,
			keyPrefix: "xarpie/",
		});
		expect(r2({ binding: "MEDIA", keyPrefix: slashes }).config).toEqual({
			binding: "MEDIA",
			publicUrl: undefined,
			keyPrefix: "",
		});
	});

	it("rejects an invalid prefix when the config is written", () => {
		expect(() => r2({ binding: "MEDIA", keyPrefix: "a/../b" })).toThrow(/Invalid R2 keyPrefix/);
	});

	it("reads keyPrefix from a storage config, as multiSite.storages entries pass it", async () => {
		const { bucket, objects } = memoryBucket();
		workerEnv.MEDIA = bucket;

		const storage = createStorage({
			binding: "MEDIA",
			keyPrefix: "tresa-motors/",
			publicUrl: "https://media.example.com/tresa-motors",
		});
		const uploaded = await storage.upload({
			key: "car.webp",
			body: new Uint8Array([1]),
			contentType: "image/webp",
		});

		expect([...objects.keys()]).toEqual(["tresa-motors/car.webp"]);
		expect(uploaded.url).toBe("https://media.example.com/tresa-motors/car.webp");
	});
});
