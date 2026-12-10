/**
 * A person whose request their resource tuples raised (an edit grant on one
 * entry, say) runs at Editor for that request, so the route has to refuse the
 * parts of it the grant doesn't cover: changing the entry's status, and links
 * that change other entries. People without grants keep their role's checks.
 */

import { Role, type RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PUT as updateContent } from "../../../src/astro/routes/api/content/[collection]/[id].js";
import { POST as createContent } from "../../../src/astro/routes/api/content/[collection]/index.js";
import type { EmDashHandlers } from "../../../src/astro/types.js";
import { ContentRepository } from "../../../src/database/repositories/content.js";
import { RelationRepository } from "../../../src/database/repositories/relation.js";
import type { Database } from "../../../src/database/types.js";
import type { EmDashRuntime } from "../../../src/emdash-runtime.js";
import {
	type GrantedAccess,
	grantedAccess,
	type ResourceAccess,
} from "../../../src/multisite/fga/enforce.js";
import { FgaEvaluator } from "../../../src/multisite/fga/evaluator.js";
import { grantCovers } from "../../../src/multisite/fga/grant-limits.js";
import {
	type FgaTuple,
	formatObject,
	parseObject,
	parseSubject,
} from "../../../src/multisite/fga/model.js";
import { runWithContext } from "../../../src/request-context.js";
import { SchemaRegistry } from "../../../src/schema/registry.js";
import {
	connectMcpHarness,
	createTestRuntime,
	handlersFromRuntime,
	isErrorResult,
} from "../../utils/mcp-runtime.js";
import { setupTestDatabaseWithCollections, teardownTestDatabase } from "../../utils/test-db.js";

function tuple(object: string, relation: string, subject: string): FgaTuple {
	const o = parseObject(object);
	const s = parseSubject(subject);
	if (!o || !s) throw new Error("bad tuple");
	return { object: o, relation, subject: s };
}

function resourceAccess(tuples: FgaTuple[]): ResourceAccess {
	const evaluator = new FgaEvaluator({
		objectTuples: async (object) =>
			tuples.filter((t) => formatObject(t.object) === formatObject(object)),
		siteOrganization: async () => "org1",
		teamMembers: async () => [],
		teamOrganization: async () => "org1",
		objectsOfType: async () => [],
	});
	return { siteId: "s1", evaluator: () => evaluator, opensEntry: async () => true };
}

const owner = { id: "user_owner", role: Role.AUTHOR as RoleLevel };
const editor = { id: "user_editor", role: Role.EDITOR as RoleLevel };
/** A Contributor on the site, raised to Editor by tuples on single entries. */
const guest = { id: "user_guest", role: Role.CONTRIBUTOR as RoleLevel };

describe("grantCovers", () => {
	const entry = { collection: "post", id: "01E", authorId: owner.id };

	it("leaves requests nothing raised to the route's own checks", async () => {
		expect(await grantCovers(undefined, guest.id, entry, "publish")).toBe(true);
	});

	it("allows what the role alone allows, on the person's own entries or anyone's", async () => {
		const none = resourceAccess([]);
		const asAuthor = grantedAccess(none, owner.id, () => Role.AUTHOR);
		expect(await grantCovers(asAuthor, owner.id, entry, "publish")).toBe(true);
		expect(
			await grantCovers(asAuthor, owner.id, { ...entry, authorId: "someone" }, "publish"),
		).toBe(false);
		const asEditor = grantedAccess(none, editor.id, () => Role.EDITOR);
		expect(await grantCovers(asEditor, editor.id, entry, "publish")).toBe(true);
	});

	it("needs the publisher relation to publish, and editor to edit", async () => {
		const edit = resourceAccess([tuple("entry:s1/post/01E", "editor", `user:${guest.id}`)]);
		const asGuest = grantedAccess(edit, guest.id, () => guest.role);
		expect(await grantCovers(asGuest, guest.id, entry, "edit")).toBe(true);
		expect(await grantCovers(asGuest, guest.id, entry, "publish")).toBe(false);
		const both = resourceAccess([
			tuple("entry:s1/post/01E", "editor", `user:${guest.id}`),
			tuple("collection:s1/post", "publisher", `user:${guest.id}`),
		]);
		const withBoth = grantedAccess(both, guest.id, () => guest.role);
		expect(await grantCovers(withBoth, guest.id, entry, "publish")).toBe(true);
	});

	it("asks a custom role for its level on the entry's collection", async () => {
		const levels: string[] = [];
		const custom = grantedAccess(resourceAccess([]), guest.id, (collection, request) => {
			levels.push(`${collection}:${request}`);
			return request === "publish" ? Role.EDITOR : Role.CONTRIBUTOR;
		});
		expect(await grantCovers(custom, guest.id, entry, "publish")).toBe(true);
		expect(levels).toEqual(["post:publish"]);
	});
});

describe("content saves raised by resource tuples", () => {
	let db: Kysely<Database>;
	let runtime: EmDashRuntime;
	let handlers: EmDashHandlers;
	let postId: string;
	let pageA: string;
	let pageB: string;

	beforeEach(async () => {
		db = await setupTestDatabaseWithCollections();
		await db
			.insertInto("users")
			.values(
				[owner, editor, guest].map((user) => ({
					id: user.id,
					email: `${user.id}@example.com`,
					name: user.id,
					role: user.role,
					email_verified: 1,
				})),
			)
			.execute();
		const registry = new SchemaRegistry(db);
		const relation = await new RelationRepository(db).create({
			slug: "page_features",
			parentCollection: "page",
			childCollection: "post",
			parentLabel: "Pages",
			childLabel: "Featured posts",
		});
		await registry.createField("page", {
			slug: "features",
			label: "Features",
			type: "reference",
			validation: { relation: relation.slug, relationSide: "parent", targetCollection: "post" },
		});
		await registry.createField("post", {
			slug: "featured_on",
			label: "Featured on",
			type: "reference",
			validation: { relation: relation.slug, relationSide: "child", targetCollection: "page" },
		});
		runtime = createTestRuntime(db);
		handlers = handlersFromRuntime(runtime);
		postId = await seed("post", "story", true);
		pageA = await seed("page", "home", true);
		pageB = await seed("page", "about", true);
		const groups = new ContentRepository(db);
		const post = await groups.findById("post", postId);
		const home = await groups.findById("page", pageA);
		await new RelationRepository(db).addReference(
			relation.slug,
			home!.translationGroup!,
			post!.translationGroup!,
		);
	});

	afterEach(async () => {
		await teardownTestDatabase(db);
	});

	async function seed(collection: string, slug: string, publish: boolean): Promise<string> {
		const created = await runtime.handleContentCreate(collection, {
			data: { title: slug },
			slug,
			authorId: owner.id,
		});
		if (!created.success) throw new Error(created.error.message);
		const id = created.data.item.id;
		if (publish) {
			const published = await runtime.handleContentPublish(collection, id);
			if (!published.success) throw new Error(published.error.message);
		}
		return id;
	}

	/** The request locals the auth middleware leaves: the raised level, and the grant when tuples raised it. */
	function as(user: { id: string; role: RoleLevel }, tuples?: FgaTuple[]) {
		if (!tuples) return { emdash: handlers, user };
		const granted: GrantedAccess = grantedAccess(resourceAccess(tuples), user.id, () => user.role);
		return { emdash: handlers, user: { ...user, role: Role.EDITOR }, grantedAccess: granted };
	}

	async function put(
		locals: ReturnType<typeof as>,
		body: Record<string, unknown>,
		collection = "post",
		id = postId,
	): Promise<Response> {
		return updateContent({
			params: { collection, id },
			request: new Request(`http://localhost/_emdash/api/content/${collection}/${id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}),
			locals,
			cache: { enabled: true, invalidate: vi.fn() },
		} as unknown as Parameters<typeof updateContent>[0]);
	}

	async function createPost(locals: ReturnType<typeof as>, body: Record<string, unknown>) {
		return createContent({
			params: { collection: "post" },
			request: new Request("http://localhost/_emdash/api/content/post", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}),
			locals,
		} as unknown as Parameters<typeof createContent>[0]);
	}

	const editPost = () => [tuple(`entry:s1/post/${postId}`, "editor", `user:${guest.id}`)];
	const publishPost = () => [tuple(`entry:s1/post/${postId}`, "publisher", `user:${guest.id}`)];
	const status = async (id = postId) =>
		(await new ContentRepository(db).findById("post", id))?.status;
	const parents = async () => {
		const content = new ContentRepository(db);
		const post = await content.findById("post", postId);
		const links = await new RelationRepository(db).getParents(
			"page_features",
			post!.translationGroup!,
		);
		const pages = await Promise.all(
			[pageA, pageB].map(async (id) => [id, (await content.findById("page", id))!] as const),
		);
		return links.map(
			(link) => pages.find(([, page]) => page.translationGroup === link.parentGroup)?.[0],
		);
	};

	describe("status", () => {
		it("leaves people without grants to their role", async () => {
			const refused = await put(as(guest), { data: { title: "x" }, status: "draft" });
			expect(refused.status).toBe(403);
			expect(await status()).toBe("published");
			const allowed = await put(as(editor), { data: { title: "x" }, status: "draft" });
			expect(allowed.status, await allowed.clone().text()).toBe(200);
			expect(await status()).toBe("draft");
		});

		it("refuses unpublishing with an edit grant alone", async () => {
			const response = await put(as(guest, editPost()), { data: { title: "x" }, status: "draft" });
			expect(response.status, await response.clone().text()).toBe(403);
			expect(await status()).toBe("published");
		});

		it("refuses setting publishedAt with an edit grant alone", async () => {
			const response = await put(as(guest, editPost()), {
				data: { title: "x" },
				publishedAt: "2020-01-01T00:00:00.000Z",
			});
			expect(response.status, await response.clone().text()).toBe(403);
		});

		it("still lets an edit grant save the entry's fields", async () => {
			const response = await put(as(guest, editPost()), { data: { title: "Revised" } });
			expect(response.status, await response.clone().text()).toBe(200);
			expect(await status()).toBe("published");
		});

		it("unpublishes for someone holding both the edit and the publish grant", async () => {
			const response = await put(as(guest, [...editPost(), ...publishPost()]), {
				data: { title: "x" },
				status: "draft",
			});
			expect(response.status, await response.clone().text()).toBe(200);
			expect(await status()).toBe("draft");
		});

		it("unpublishes for an Author with an edit grant on their own entry", async () => {
			const tuples = [tuple(`entry:s1/post/${postId}`, "editor", `user:${owner.id}`)];
			const response = await put(as(owner, tuples), { data: { title: "x" }, status: "draft" });
			expect(response.status, await response.clone().text()).toBe(200);
		});
	});

	describe("references", () => {
		it("leaves people without grants to their role", async () => {
			const response = await put(as(editor), { data: {}, references: { featured_on: [pageB] } });
			expect(response.status, await response.clone().text()).toBe(200);
		});

		it("refuses linking the entry into, or out of, entries the grant doesn't cover", async () => {
			const add = await put(as(guest, editPost()), {
				data: {},
				references: { featured_on: [pageA, pageB] },
			});
			expect(add.status, await add.clone().text()).toBe(403);
			const remove = await put(as(guest, editPost()), {
				data: {},
				references: { featured_on: [] },
			});
			expect(remove.status, await remove.clone().text()).toBe(403);
			expect(await parents()).toEqual([pageA]);
		});

		it("allows an unchanged selection, and links into entries the person may edit too", async () => {
			const same = await put(as(guest, editPost()), {
				data: {},
				references: { featured_on: [pageA] },
			});
			expect(same.status, await same.clone().text()).toBe(200);
			const both = [...editPost(), tuple(`entry:s1/page/${pageB}`, "editor", `user:${guest.id}`)];
			const add = await put(as(guest, both), {
				data: {},
				references: { featured_on: [pageA, pageB] },
			});
			expect(add.status, await add.clone().text()).toBe(200);
		});

		it("lets a field on the parent end change the entry's own selection", async () => {
			const tuples = [tuple(`entry:s1/page/${pageB}`, "editor", `user:${guest.id}`)];
			const response = await put(
				as(guest, tuples),
				{ data: {}, references: { features: [postId] } },
				"page",
				pageB,
			);
			expect(response.status, await response.clone().text()).toBe(200);
		});

		it("refuses a new entry's links into entries a create grant doesn't cover", async () => {
			const creator = [tuple("collection:s1/post", "creator", `user:${guest.id}`)];
			const granted = grantedAccess(resourceAccess(creator), guest.id, () => guest.role);
			const locals = { emdash: handlers, user: guest, grantedAccess: granted };
			const refused = await createPost(locals, {
				data: { title: "new" },
				references: { featured_on: [pageA] },
			});
			expect(refused.status, await refused.clone().text()).toBe(403);
			const allowed = await createPost(as(guest), {
				data: { title: "new" },
				references: { featured_on: [pageA] },
			});
			expect(allowed.status, await allowed.clone().text()).toBe(201);
		});
	});

	describe("over MCP", () => {
		async function update(tuples: FgaTuple[], args: Record<string, unknown>) {
			const harness = await connectMcpHarness({ db, userId: guest.id, userRole: guest.role });
			try {
				const current = await runtime.handleContentGet("post", postId);
				if (!current.success) throw new Error("read failed");
				return await runWithContext(
					{ editMode: false, resourceAccess: resourceAccess(tuples) },
					() =>
						harness.client.callTool({
							name: "content_update",
							arguments: { collection: "post", id: postId, _rev: current.data._rev, ...args },
						}),
				);
			} finally {
				await harness.cleanup();
			}
		}

		it("refuses a status change with an edit grant alone", async () => {
			expect(isErrorResult(await update(editPost(), { status: "draft" }))).toBe(true);
			expect(await status()).toBe("published");
		});

		it("changes the status for someone holding both grants", async () => {
			const result = await update([...editPost(), ...publishPost()], { status: "draft" });
			expect(isErrorResult(result), JSON.stringify(result)).toBe(false);
			expect(await status()).toBe("draft");
		});
	});
});
