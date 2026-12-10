import { ulid } from "ulidx";
import { afterEach, beforeEach, expect, it } from "vitest";

import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import { createMediaProvider } from "../../../src/media/local-runtime.js";
import { BlockTypeRegistry } from "../../../src/schema/block-type-registry.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import { createTestRuntime } from "../../utils/mcp-runtime.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

const SEEDED = "https://machanigroup.com/leadership/x.jpg";

describeEachDialect("saving media values that carry only a src", (dialect) => {
	let ctx: DialectTestContext;
	let runtime: EmDashRuntime;
	let mediaId: string;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
		const registry = new SchemaRegistry(ctx.db);
		await registry.createCollection({ slug: "people", label: "People" });
		await registry.createField("people", { slug: "title", label: "Title", type: "string" });
		await registry.createField("people", {
			slug: "photo",
			label: "Photo",
			type: "image",
			options: { darkVariant: true },
		});
		await registry.createField("people", { slug: "cv", label: "CV", type: "file" });
		await new BlockTypeRegistry(ctx.db).createBlockType({
			slug: "profile",
			label: "Profile",
			fields: [{ slug: "file", label: "File", type: "file" }],
		});
		await registry.createField("people", {
			slug: "layout",
			label: "Layout",
			type: "blocks",
			validation: { allowedTypes: ["profile"] },
		});

		mediaId = ulid();
		await ctx.db
			.insertInto("media")
			.values({
				id: mediaId,
				filename: "portrait.jpg",
				mime_type: "image/jpeg",
				size: 100,
				width: 800,
				height: 1000,
				alt: null,
				caption: null,
				storage_key: `${mediaId}.jpg`,
				content_hash: null,
				blurhash: null,
				dominant_color: null,
				status: "ready",
				author_id: null,
			})
			.execute();

		runtime = createTestRuntime(ctx.db);
		runtime.mediaProviders.set("local", createMediaProvider({ db: ctx.db }));
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function create(data: Record<string, unknown>) {
		const result = await runtime.handleContentCreate("people", {
			slug: `p-${ulid().toLowerCase()}`,
			data: { title: "Person", ...data },
		});
		if (!result.success) throw new Error(`create failed: ${JSON.stringify(result.error)}`);
		return result.data.item;
	}

	it("keeps a seeded image when an editor saves the entry untouched", async () => {
		const item = await create({ photo: { src: SEEDED, alt: "Leader" } });
		const stored = item.data as Record<string, unknown>;
		const updated = await runtime.handleContentUpdate("people", item.id, {
			data: { title: "Person, edited", photo: stored.photo },
		});
		expect(updated.success).toBe(true);
		if (!updated.success) return;
		expect((updated.data.item.data as Record<string, unknown>).photo).toEqual({
			provider: "external",
			id: "",
			src: SEEDED,
			alt: "Leader",
		});
	});

	it("keeps an image marked local that has only a src", async () => {
		const item = await create({ photo: { provider: "local", id: "", src: SEEDED } });
		expect((item.data as Record<string, unknown>).photo).toMatchObject({
			provider: "external",
			src: SEEDED,
		});
	});

	it("keeps an image marked local that has only an internal file URL", async () => {
		const src = `/_emdash/api/media/file/${mediaId}.jpg`;
		const item = await create({ photo: { provider: "local", id: "", src } });
		const photo = (item.data as Record<string, unknown>).photo as Record<string, unknown>;
		expect(photo).toMatchObject({ provider: "external", src });
	});

	it("keeps a file field that has only a src", async () => {
		const item = await create({ cv: { src: "https://machanigroup.com/files/cv.pdf" } });
		expect((item.data as Record<string, unknown>).cv).toMatchObject({
			provider: "external",
			src: "https://machanigroup.com/files/cv.pdf",
		});
	});

	it("keeps a block file field that has only a src", async () => {
		const item = await create({
			layout: [
				{
					_type: "profile",
					_key: "profile-key",
					_version: 1,
					file: { id: "", src: "https://machanigroup.com/files/cv.pdf" },
				},
			],
		});
		const [block] = (item.data as Record<string, unknown>).layout as Record<string, unknown>[];
		expect(block?.file).toMatchObject({
			provider: "external",
			src: "https://machanigroup.com/files/cv.pdf",
		});
	});

	it("keeps a dark variant that has only a src", async () => {
		const item = await create({
			photo: { id: mediaId, provider: "local", darkVariant: { src: SEEDED } },
		});
		const photo = (item.data as Record<string, unknown>).photo as Record<string, unknown>;
		expect(photo.darkVariant).toMatchObject({ provider: "external", src: SEEDED });
	});
});
