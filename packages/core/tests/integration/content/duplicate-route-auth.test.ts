import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	handleContentCreate,
	handleContentDuplicate,
	handleContentGet,
	handleContentTranslations,
} from "../../../src/api/index.js";
import { POST as duplicateRoute } from "../../../src/astro/routes/api/content/[collection]/[id]/duplicate.js";
import type { Database } from "../../../src/database/types.js";
import { setI18nConfig } from "../../../src/i18n/config.js";
import { setupTestDatabaseWithCollections, teardownTestDatabase } from "../../utils/test-db.js";

describe("POST /content/{collection}/{id}/duplicate", () => {
	let db: Kysely<Database>;
	let enId: string;

	beforeEach(async () => {
		setI18nConfig({ defaultLocale: "en", locales: ["en", "fr"] });
		db = await setupTestDatabaseWithCollections();
		const en = await handleContentCreate(db, "post", {
			data: { title: "Hello" },
			slug: "hello",
			locale: "en",
			authorId: "author-1",
		});
		if (!en.success) throw new Error(en.error.message);
		enId = en.data.item.id;
		const fr = await handleContentCreate(db, "post", {
			data: { title: "Bonjour" },
			slug: "bonjour",
			locale: "fr",
			translationOf: enId,
			authorId: "translator-1",
		});
		if (!fr.success) throw new Error(fr.error.message);
	});

	afterEach(async () => {
		setI18nConfig(null);
		await teardownTestDatabase(db);
	});

	function call(user: { id: string; role: number }, body?: unknown) {
		const request = new Request(`http://localhost/_emdash/api/content/post/${enId}/duplicate`, {
			method: "POST",
			...(body === undefined
				? {}
				: { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
		});
		return duplicateRoute({
			params: { collection: "post", id: enId },
			request,
			locals: {
				emdash: {
					handleContentGet: (collection: string, id: string) =>
						handleContentGet(db, collection, id),
					handleContentGetForWrite: (collection: string, id: string) =>
						handleContentGet(db, collection, id),
					handleContentTranslations: (collection: string, id: string) =>
						handleContentTranslations(db, collection, id),
					handleContentDuplicate: (
						collection: string,
						id: string,
						authorId?: string,
						options?: { allTranslations?: boolean },
					) => handleContentDuplicate(db, collection, id, authorId, options),
				},
				user,
			},
		} as unknown as Parameters<typeof duplicateRoute>[0]);
	}

	it("lets an author copy their own translation", async () => {
		const response = await call({ id: "author-1", role: Role.AUTHOR });
		expect(response.status).toBe(201);
	});

	it("refuses an author copying all translations when one belongs to someone else", async () => {
		const response = await call({ id: "author-1", role: Role.AUTHOR }, { allTranslations: true });
		expect(response.status).toBe(403);
	});

	it("lets an editor copy all translations", async () => {
		const response = await call({ id: "editor-1", role: Role.EDITOR }, { allTranslations: true });
		expect(response.status).toBe(201);
		const body = (await response.json()) as {
			data: { item: { locale: string }; translations: Array<{ locale: string }> };
		};
		expect(body.data.item.locale).toBe("en");
		expect(body.data.translations.map((copy) => copy.locale)).toEqual(["fr"]);
	});

	it("refuses a contributor, who cannot create content", async () => {
		const response = await call({ id: "author-1", role: Role.CONTRIBUTOR });
		expect(response.status).toBe(403);
	});
});
