import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handleMediaList, handleMediaUpdate } from "../../../src/api/handlers/media.js";
import * as migration from "../../../src/database/migrations/100_media_alt_decorative.js";
import { MediaRepository } from "../../../src/database/repositories/media.js";
import {
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

describeEachDialect("media alt text", (dialect) => {
	let ctx: DialectTestContext;

	beforeEach(async () => {
		ctx = await setupForDialect(dialect);
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	async function seed() {
		const repo = new MediaRepository(ctx.db);
		const image = (filename: string, alt?: string) =>
			repo.create({ filename, mimeType: "image/jpeg", storageKey: filename, alt });
		return {
			repo,
			described: await image("described.jpg", "A described photo"),
			missing: await image("missing.jpg"),
			blank: await image("blank.jpg", "   "),
			decorative: await repo.create({
				filename: "decorative.png",
				mimeType: "image/png",
				storageKey: "decorative.png",
				alt: "ignored",
				decorative: true,
			}),
			pdf: await repo.create({
				filename: "report.pdf",
				mimeType: "application/pdf",
				storageKey: "report.pdf",
			}),
		};
	}

	it("lists only images with no alt text that are not decorative", async () => {
		const { missing, blank } = await seed();

		const listed = await handleMediaList(ctx.db, { missingAlt: true });
		expect(listed.success).toBe(true);
		expect(listed.data?.items.map((item) => item.id).toSorted()).toEqual(
			[missing.id, blank.id].toSorted(),
		);

		const paged = await handleMediaList(ctx.db, { missingAlt: true, page: 1 });
		expect(paged.data?.totalCount).toBe(2);

		const all = await handleMediaList(ctx.db, {});
		expect(all.data?.items).toHaveLength(5);
	});

	it("stores a decorative image with empty alt text", async () => {
		const { decorative } = await seed();
		expect(decorative).toMatchObject({ decorative: true, alt: "" });
	});

	it("clears alt text when an image is marked decorative, and the mark when alt text is added", async () => {
		const { missing } = await seed();

		const marked = await handleMediaUpdate(ctx.db, missing.id, { decorative: true });
		expect(marked.data?.item).toMatchObject({ decorative: true, alt: "" });
		expect((await handleMediaList(ctx.db, { missingAlt: true })).data?.items).toHaveLength(1);

		const described = await handleMediaUpdate(ctx.db, missing.id, { alt: "Now described" });
		expect(described.data?.item).toMatchObject({ decorative: false, alt: "Now described" });

		const remarked = await handleMediaUpdate(ctx.db, missing.id, {
			alt: "Overwritten",
			decorative: true,
		});
		expect(remarked.data?.item).toMatchObject({ decorative: true, alt: "" });

		const unmarked = await handleMediaUpdate(ctx.db, missing.id, { decorative: false });
		expect(unmarked.data?.item).toMatchObject({ decorative: false, alt: "" });
		expect(
			(await handleMediaList(ctx.db, { missingAlt: true })).data?.items.map((item) => item.id),
		).toContain(missing.id);
	});

	describe("migration", () => {
		it("adds the column to existing media as not decorative, and can run again", async () => {
			const { described } = await seed();
			await migration.down(ctx.db as never);
			await migration.up(ctx.db as never);
			await migration.up(ctx.db as never);

			const row = await sql<{ decorative: number }>`
				select decorative from media where id = ${described.id}
			`.execute(ctx.db);
			expect(Number(row.rows[0]?.decorative)).toBe(0);
		});
	});
});
