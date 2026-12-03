import { Role } from "@emdash-cms/auth";
import type { APIContext } from "astro";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as restoreRevision } from "../../../src/astro/routes/api/revisions/[revisionId]/restore.js";
import type { Database } from "../../../src/database/types.js";
import { setupTestDatabase, teardownTestDatabase } from "../../utils/test-db.js";

const ENTRY_ID = "01JXENTRY0000000000000000";
const REVISION_ID = "01JXREVISION0000000000000";
const OWNER = "user-owner";

describe("POST /revisions/{id}/restore with publish", () => {
	let db: Kysely<Database>;

	beforeEach(async () => {
		db = await setupTestDatabase();
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	function call(
		body: Record<string, unknown>,
		user: { id: string; role: number },
		restoreResult: unknown = { success: true, data: { item: { status: "draft" } } },
	) {
		const handleRevisionRestore = vi.fn().mockResolvedValue(restoreResult);
		const handleContentPublish = vi
			.fn()
			.mockResolvedValue({ success: true, data: { item: { status: "published" } } });
		const url = `http://localhost/_emdash/api/revisions/${REVISION_ID}/restore`;
		const response = restoreRevision({
			params: { revisionId: REVISION_ID },
			request: new Request(url, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}),
			url: new URL(url),
			locals: {
				user,
				emdash: {
					db,
					handleRevisionGet: vi.fn().mockResolvedValue({
						success: true,
						data: { item: { collection: "posts", entryId: ENTRY_ID } },
					}),
					handleContentGetById: vi.fn().mockResolvedValue({
						success: true,
						data: { item: { id: ENTRY_ID, authorId: OWNER } },
					}),
					handleRevisionRestore,
					handleContentPublish,
				},
			},
			cache: { enabled: false, invalidate: vi.fn() },
		} as unknown as APIContext);
		return { response, handleRevisionRestore, handleContentPublish };
	}

	it("publishes the restored version when asked", async () => {
		const { response, handleContentPublish } = call(
			{ publish: true },
			{ id: "user-editor", role: Role.EDITOR },
		);

		const res = await response;
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ data: { item: { status: "published" } } });
		expect(handleContentPublish).toHaveBeenCalledWith(
			"posts",
			ENTRY_ID,
			expect.objectContaining({ actor: { id: "user-editor", role: Role.EDITOR } }),
		);
	});

	it("leaves the restored version as the draft by default", async () => {
		const { response, handleContentPublish } = call({}, { id: "user-editor", role: Role.EDITOR });

		expect((await response).status).toBe(200);
		expect(handleContentPublish).not.toHaveBeenCalled();
	});

	it("refuses someone who can't edit and publish the entry, before restoring", async () => {
		const { response, handleRevisionRestore, handleContentPublish } = call(
			{ publish: true },
			{ id: "user-other-author", role: Role.AUTHOR },
		);

		expect((await response).status).toBe(403);
		expect(handleRevisionRestore).not.toHaveBeenCalled();
		expect(handleContentPublish).not.toHaveBeenCalled();
	});

	it("does not publish when the restore fails", async () => {
		const { response, handleContentPublish } = call(
			{ publish: true },
			{ id: "user-editor", role: Role.EDITOR },
			{ success: false, error: { code: "CONFLICT", message: "Changed" } },
		);

		expect((await response).status).toBe(409);
		expect(handleContentPublish).not.toHaveBeenCalled();
	});
});
