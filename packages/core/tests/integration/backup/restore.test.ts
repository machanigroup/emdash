import { sql } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	BACKUP_RESTORE_MAX_BYTES,
	parseBackupFile,
	previewBackupRestore,
	readBackupUpload,
	restoreBackup,
	type ParsedBackup,
} from "../../../src/api/handlers/backup-restore.js";
import { BACKUP_STORAGE_PREFIX, generateBackupJson } from "../../../src/api/handlers/backup.js";
import { OptionsRepository } from "../../../src/database/repositories/options.js";
import type { Storage } from "../../../src/storage/types.js";
import {
	describeEachDialect,
	setupForDialectWithCollections,
	teardownForDialect,
	type DialectTestContext,
} from "../../utils/test-db.js";

function memoryStorage(): Storage & { keys(): string[] } {
	const files = new Map<string, Uint8Array>();
	return {
		keys: () => [...files.keys()],
		async upload(options) {
			if (!(options.body instanceof Uint8Array)) throw new Error("Uint8Array bodies only");
			files.set(options.key, options.body);
			return { key: options.key, url: options.key, size: options.body.byteLength };
		},
		async download(key) {
			const body = files.get(key);
			if (!body) throw new Error("not found");
			return {
				body: new Blob([body]).stream(),
				contentType: "application/json",
				size: body.length,
			};
		},
		async delete(key) {
			files.delete(key);
		},
		async exists(key) {
			return files.has(key);
		},
		async list(options) {
			return {
				files: [...files.entries()]
					.filter(([key]) => key.startsWith(options?.prefix ?? ""))
					.map(([key, body]) => ({ key, size: body.length, lastModified: new Date() })),
			};
		},
		async getSignedUploadUrl() {
			throw new Error("not implemented");
		},
		getPublicUrl: (key) => key,
	};
}

const NOW = "2026-11-01T10:00:00.000Z";

describeEachDialect("backup restore", (dialect) => {
	let ctx: DialectTestContext;
	let storage: ReturnType<typeof memoryStorage>;

	async function addPost(id: string, slug: string, title: string, group = id) {
		await sql`
			INSERT INTO ec_post (id, slug, status, title, created_at, updated_at, version, locale, translation_group)
			VALUES (${id}, ${slug}, 'published', ${title}, ${NOW}, ${NOW}, 1, 'en', ${group})
		`.execute(ctx.db);
	}

	async function post(id: string) {
		const { rows } = await sql<{ title: string; deleted_at: string | null }>`
			SELECT title, deleted_at FROM ec_post WHERE id = ${id}
		`.execute(ctx.db);
		return rows[0];
	}

	async function takeBackup(): Promise<ParsedBackup> {
		const parsed = await parseBackupFile(
			new TextEncoder().encode(await generateBackupJson(ctx.db)),
		);
		if (!parsed.success) throw new Error(parsed.error.message);
		return parsed.data;
	}

	function restore(parsed: ParsedBackup, confirm = "Northwind") {
		return restoreBackup(ctx.db, storage, parsed, {
			digest: parsed.digest,
			confirm,
			actorId: "admin-1",
			retention: 7,
		});
	}

	beforeEach(async () => {
		ctx = await setupForDialectWithCollections(dialect);
		storage = memoryStorage();
		await new OptionsRepository(ctx.db).set("site:title", "Northwind");
		await addPost("p1", "first", "First");
		await addPost("p2", "second", "Second");
		await ctx.db
			.insertInto("taxonomies")
			.values({ id: "t1", name: "category", slug: "news", label: "News", translation_group: "t1" })
			.execute();
		await ctx.db
			.insertInto("content_taxonomies")
			.values({ collection: "post", entry_id: "p1", taxonomy_id: "t1" })
			.execute();
	});

	afterEach(async () => {
		await teardownForDialect(ctx);
	});

	it("previews entries the restore adds, changes and moves to the trash", async () => {
		const backup = await takeBackup();
		await sql`UPDATE ec_post SET title = 'Edited' WHERE id = 'p1'`.execute(ctx.db);
		await sql`DELETE FROM ec_post WHERE id = 'p2'`.execute(ctx.db);
		await addPost("p3", "third", "Third");

		const result = await previewBackupRestore(ctx.db, backup);
		if (!result.success) throw new Error(result.error.message);
		const posts = result.data.collections.find((changes) => changes.collection === "post");

		expect(result.data.blockers).toEqual([]);
		expect(result.data.confirmation).toBe("Northwind");
		expect(result.data.totals).toEqual({ added: 1, changed: 1, removed: 1 });
		expect(posts?.samples.added.map((entry) => entry.title)).toEqual(["Second"]);
		expect(posts?.samples.changed.map((entry) => entry.title)).toEqual(["First"]);
		expect(posts?.samples.removed.map((entry) => entry.title)).toEqual(["Third"]);
	});

	it("restores entries and taxonomy assignments after a safety backup, and records it", async () => {
		const backup = await takeBackup();
		await sql`UPDATE ec_post SET title = 'Edited' WHERE id = 'p1'`.execute(ctx.db);
		await sql`DELETE FROM ec_post WHERE id = 'p2'`.execute(ctx.db);
		await sql`DELETE FROM content_taxonomies`.execute(ctx.db);
		await addPost("p3", "third", "Third");

		const result = await restore(backup);
		if (!result.success) throw new Error(result.error.message);

		expect((await post("p1"))?.title).toBe("First");
		expect((await post("p2"))?.title).toBe("Second");
		expect((await post("p3"))?.deleted_at).not.toBeNull();
		const assignments = await ctx.db.selectFrom("content_taxonomies").selectAll().execute();
		expect(assignments.map((row) => row.entry_id)).toEqual(["p1"]);

		expect(storage.keys()).toEqual([`${BACKUP_STORAGE_PREFIX}${result.data.safetyBackup}`]);
		const audit = await ctx.db
			.selectFrom("audit_logs")
			.select(["action", "status", "actor_id"])
			.execute();
		expect(audit).toEqual([{ action: "backup_restore", status: "success", actor_id: "admin-1" }]);
	});

	it("changes nothing when the confirmation text does not match", async () => {
		const backup = await takeBackup();
		await sql`UPDATE ec_post SET title = 'Edited' WHERE id = 'p1'`.execute(ctx.db);

		const result = await restore(backup, "northwind");

		expect(result.success).toBe(false);
		if (!result.success) expect(result.error.code).toBe("BACKUP_CONFIRMATION_MISMATCH");
		expect((await post("p1"))?.title).toBe("Edited");
		expect(storage.keys()).toEqual([]);
	});

	it("refuses a file other than the one previewed", async () => {
		const backup = await takeBackup();
		const result = await restoreBackup(ctx.db, storage, backup, {
			digest: `sha256:${"0".repeat(64)}`,
			confirm: "Northwind",
			actorId: "admin-1",
			retention: 7,
		});
		expect(result.success).toBe(false);
		if (!result.success) expect(result.error.code).toBe("BACKUP_DIGEST_MISMATCH");
	});

	it("blocks a restore whose entry slug is taken by another entry on the site", async () => {
		const backup = await takeBackup();
		await sql`DELETE FROM ec_post WHERE id = 'p2'`.execute(ctx.db);
		await addPost("p9", "second", "Usurper");

		const result = await restore(backup);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.code).toBe("BACKUP_RESTORE_BLOCKED");
			expect(result.error.details?.blockers).toEqual([
				{ code: "slug_conflict", collection: "post", detail: "second" },
			]);
		}
		expect(await post("p2")).toBeUndefined();
	});

	it("blocks a restore of a collection the site does not have", async () => {
		const backup = await takeBackup();
		backup.file.tables._emdash_collections = [
			...(backup.file.tables._emdash_collections ?? []),
			{ id: "c-gone", slug: "products" },
		];

		const result = await previewBackupRestore(ctx.db, backup);

		if (!result.success) throw new Error(result.error.message);
		expect(result.data.blockers).toContainEqual({
			code: "collection_missing",
			collection: "products",
		});
	});
});

describe("backup file checks", () => {
	it("rejects files that are not EmDash backups", async () => {
		const result = await parseBackupFile(new TextEncoder().encode('{"format":"other"}'));
		expect(result.success).toBe(false);
		if (!result.success) expect(result.error.code).toBe("BACKUP_INVALID");
	});

	it("rejects uploads larger than the limit without reading them", async () => {
		const request = new Request("https://example.com", {
			method: "POST",
			body: "{}",
			headers: { "Content-Length": String(BACKUP_RESTORE_MAX_BYTES + 1) },
		});
		const result = await readBackupUpload(request);
		expect(result.success).toBe(false);
		if (!result.success) expect(result.error.code).toBe("BACKUP_TOO_LARGE");
	});
});
