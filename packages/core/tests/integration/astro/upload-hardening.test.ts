import type { APIContext } from "astro";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import { handleMediaCreate } from "../../../src/api/handlers/media.js";
import { POST as postMedia } from "../../../src/astro/routes/api/media.js";
import { POST as postConfirm } from "../../../src/astro/routes/api/media/[id]/confirm.js";
import { PUT as putUpload } from "../../../src/astro/routes/api/media/[id]/upload.js";
import { POST as postUploadUrl } from "../../../src/astro/routes/api/media/upload-url.js";
import {
	GET as getUploads,
	PUT as putUploads,
} from "../../../src/astro/routes/api/settings/uploads.js";
import { MediaRepository } from "../../../src/database/repositories/media.js";
import type { Database } from "../../../src/database/types.js";
import { EmDashStorageError } from "../../../src/storage/types.js";
import { PNG_4x4 } from "../../utils/image-fixtures.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const MB = 1024 * 1024;
const ADMIN = { id: "admin-1", role: 50 } as const;
const AUTHOR = { id: "author-1", role: 30 } as const;
const MALICIOUS_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="1" height="1"/></svg>';
const CLEAN_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"></rect></svg>';

function memoryStorage(options: { signed?: boolean } = {}) {
	const objects = new Map<string, Uint8Array>();
	return {
		objects,
		async upload(input: { key: string; body: Uint8Array | ReadableStream<Uint8Array> }) {
			const bytes =
				input.body instanceof Uint8Array
					? input.body
					: new Uint8Array(await new Response(input.body).arrayBuffer());
			objects.set(input.key, bytes);
			return { key: input.key, url: `/media/${input.key}`, size: bytes.byteLength };
		},
		async download(key: string, opts?: { range?: { offset: number; length?: number } }) {
			const bytes = objects.get(key);
			if (!bytes) throw new EmDashStorageError("File not found", "NOT_FOUND");
			const part = opts?.range
				? bytes.subarray(opts.range.offset, opts.range.offset + (opts.range.length ?? bytes.length))
				: bytes;
			return {
				body: new Response(part).body as ReadableStream<Uint8Array>,
				contentType: "application/octet-stream",
				size: bytes.byteLength,
			};
		},
		async delete(key: string) {
			objects.delete(key);
		},
		async exists(key: string) {
			return objects.has(key);
		},
		async getSignedUploadUrl(input: { key: string; contentType: string }) {
			if (!options.signed) throw new EmDashStorageError("unsupported", "NOT_SUPPORTED");
			return {
				url: `https://storage.example/${input.key}`,
				method: "PUT" as const,
				headers: { "Content-Type": input.contentType },
				expiresAt: new Date(Date.now() + 60_000).toISOString(),
			};
		},
	};
}

type MemoryStorage = ReturnType<typeof memoryStorage>;

function context(
	db: Kysely<Database>,
	request: Request,
	storage: MemoryStorage | null,
	user: { id: string; role: number } = ADMIN,
	params: Record<string, string> = {},
): APIContext {
	return {
		params,
		url: new URL(request.url),
		request,
		locals: {
			emdash: {
				db,
				storage,
				config: { maxUploadSize: 50 * MB },
				handleMediaCreate: (input: Parameters<typeof handleMediaCreate>[1]) =>
					handleMediaCreate(db, input),
			},
			user: { email: "person@example.com", name: "Person", ...user },
		},
	} as unknown as APIContext;
}

function json(url: string, method: string, body: unknown): Request {
	return new Request(`http://localhost${url}`, {
		method,
		headers: { "Content-Type": "application/json", "X-EmDash-Request": "1" },
		body: JSON.stringify(body),
	});
}

function multipart(file: File): Request {
	const form = new FormData();
	form.set("file", file);
	return new Request("http://localhost/_emdash/api/media", {
		method: "POST",
		headers: { "X-EmDash-Request": "1" },
		body: form,
	});
}

describeEachDialect("upload hardening", (dialect) => {
	let ctx: DialectTestContext;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function setPolicy(policy: unknown) {
		const response = await putUploads(
			context(ctx.db, json("/_emdash/api/settings/uploads", "PUT", policy), null),
		);
		expect(response.status).toBe(200);
	}

	it("lets only people who manage settings read or change the rules", async () => {
		const read = await getUploads(
			context(ctx.db, json("/_emdash/api/settings/uploads", "GET", undefined), null, AUTHOR),
		);
		const write = await putUploads(
			context(
				ctx.db,
				json("/_emdash/api/settings/uploads", "PUT", { allowedTypes: null, sizeLimits: [] }),
				null,
				AUTHOR,
			),
		);
		expect([read.status, write.status]).toEqual([403, 403]);
	});

	it("stores the site's rules and reports the defaults", async () => {
		await setPolicy({
			allowedTypes: ["Image/PNG", "video/"],
			sizeLimits: [{ type: "video/", maxBytes: 20 * MB }],
		});
		const response = await getUploads(
			context(ctx.db, json("/_emdash/api/settings/uploads", "GET", undefined), null),
		);
		const body = (await response.json()) as { data: Record<string, unknown> };
		expect(body.data).toMatchObject({
			policy: {
				allowedTypes: ["image/png", "video/"],
				sizeLimits: [{ type: "video/", maxBytes: 20 * MB }],
			},
			maxUploadSize: 50 * MB,
		});
		expect(body.data.defaultAllowedTypes).toContain("application/pdf");
	});

	it("rejects invalid rules", async () => {
		const response = await putUploads(
			context(
				ctx.db,
				json("/_emdash/api/settings/uploads", "PUT", {
					allowedTypes: ["not a type"],
					sizeLimits: [
						{ type: "image/", maxBytes: 1 },
						{ type: "image/", maxBytes: 2 },
					],
				}),
				null,
			),
		);
		expect(response.status).toBe(400);
	});

	it("refuses types outside the site's list on every upload route", async () => {
		await setPolicy({ allowedTypes: ["image/"], sizeLimits: [] });
		const storage = memoryStorage({ signed: true });
		const direct = await postMedia(
			context(
				ctx.db,
				multipart(new File(["%PDF-1.7"], "a.pdf", { type: "application/pdf" })),
				storage,
			),
		);
		const signed = await postUploadUrl(
			context(
				ctx.db,
				json("/_emdash/api/media/upload-url", "POST", {
					filename: "a.pdf",
					contentType: "application/pdf",
					size: 8,
				}),
				storage,
			),
		);
		expect([direct.status, signed.status]).toEqual([400, 400]);
		expect(storage.objects.size).toBe(0);
	});

	it("applies the most specific size limit for a type", async () => {
		await setPolicy({ allowedTypes: null, sizeLimits: [{ type: "image/png", maxBytes: 64 }] });
		const storage = memoryStorage({ signed: true });
		const direct = await postMedia(
			context(ctx.db, multipart(new File([PNG_4x4], "a.png", { type: "image/png" })), storage),
		);
		const signed = await postUploadUrl(
			context(
				ctx.db,
				json("/_emdash/api/media/upload-url", "POST", {
					filename: "a.png",
					contentType: "image/png",
					size: 65,
				}),
				storage,
			),
		);
		expect(PNG_4x4.byteLength).toBeGreaterThan(64);
		expect([direct.status, signed.status]).toEqual([413, 413]);
	});

	it("refuses a file whose contents are not the type it claims", async () => {
		const storage = memoryStorage();
		const response = await postMedia(
			context(
				ctx.db,
				multipart(
					new File(["<html><script>alert(1)</script></html>"], "a.png", { type: "image/png" }),
				),
				storage,
			),
		);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: { code: "INVALID_TYPE" } });
		expect(storage.objects.size).toBe(0);
	});

	it("stores a sanitized copy of an SVG the site allows", async () => {
		await setPolicy({ allowedTypes: ["image/svg+xml", "image/png"], sizeLimits: [] });
		const storage = memoryStorage();
		const response = await postMedia(
			context(
				ctx.db,
				multipart(new File([MALICIOUS_SVG], "logo.svg", { type: "image/svg+xml" })),
				storage,
			),
		);
		expect(response.status).toBe(201);
		const { data } = (await response.json()) as {
			data: { item: { storageKey: string; size: number } };
		};
		expect(new TextDecoder().decode(storage.objects.get(data.item.storageKey))).toBe(CLEAN_SVG);
		expect(data.item.size).toBe(CLEAN_SVG.length);
	});

	it("sanitizes a signed SVG upload when it is confirmed", async () => {
		await setPolicy({ allowedTypes: ["image/svg+xml"], sizeLimits: [] });
		const storage = memoryStorage({ signed: true });
		const urlResponse = await postUploadUrl(
			context(
				ctx.db,
				json("/_emdash/api/media/upload-url", "POST", {
					filename: "logo.svg",
					contentType: "image/svg+xml",
					size: MALICIOUS_SVG.length,
				}),
				storage,
			),
		);
		const { data } = (await urlResponse.json()) as {
			data: { mediaId: string; storageKey: string };
		};
		storage.objects.set(data.storageKey, new TextEncoder().encode(MALICIOUS_SVG));

		const confirm = await postConfirm(
			context(
				ctx.db,
				json(`/_emdash/api/media/${data.mediaId}/confirm`, "POST", {}),
				storage,
				ADMIN,
				{
					id: data.mediaId,
				},
			),
		);
		expect(confirm.status).toBe(200);
		const confirmed = await new MediaRepository(ctx.db).findById(data.mediaId);
		expect(new TextDecoder().decode(storage.objects.get(confirmed!.storageKey))).toBe(CLEAN_SVG);
		expect(confirmed).toMatchObject({
			status: "ready",
			size: CLEAN_SVG.length,
		});
	});

	it("fails a signed upload whose stored contents are not the claimed type", async () => {
		const storage = memoryStorage({ signed: true });
		const html = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");
		const urlResponse = await postUploadUrl(
			context(
				ctx.db,
				json("/_emdash/api/media/upload-url", "POST", {
					filename: "photo.jpg",
					contentType: "image/jpeg",
					size: html.byteLength,
				}),
				storage,
			),
		);
		const { data } = (await urlResponse.json()) as {
			data: { mediaId: string; storageKey: string };
		};
		storage.objects.set(data.storageKey, html);

		const confirm = await postConfirm(
			context(
				ctx.db,
				json(`/_emdash/api/media/${data.mediaId}/confirm`, "POST", {}),
				storage,
				ADMIN,
				{
					id: data.mediaId,
				},
			),
		);
		expect(confirm.status).toBe(400);
		expect(storage.objects.has(data.storageKey)).toBe(false);
		expect(await new MediaRepository(ctx.db).findById(data.mediaId)).toMatchObject({
			status: "failed",
		});
	});

	it("refuses a streamed upload whose contents are not the claimed type", async () => {
		const storage = memoryStorage();
		const urlResponse = await postUploadUrl(
			context(
				ctx.db,
				json("/_emdash/api/media/upload-url", "POST", {
					filename: "photo.jpg",
					contentType: "image/jpeg",
					size: PNG_4x4.byteLength,
				}),
				storage,
			),
		);
		const { data } = (await urlResponse.json()) as { data: { mediaId: string; uploadUrl: string } };
		const upload = await putUpload(
			context(
				ctx.db,
				new Request(`http://localhost${data.uploadUrl}`, {
					method: "PUT",
					headers: { "Content-Type": "image/jpeg", "X-EmDash-Request": "1" },
					body: PNG_4x4,
				}),
				storage,
				ADMIN,
				{ id: data.mediaId },
			),
		);
		expect(upload.status).toBe(400);
		expect(storage.objects.size).toBe(0);
		expect(await new MediaRepository(ctx.db).findById(data.mediaId)).toMatchObject({
			status: "pending",
		});
	});
});
