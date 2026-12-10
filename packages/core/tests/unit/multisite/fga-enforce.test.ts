import { Role } from "@emdash-cms/auth";
import { Kysely, SqliteDialect, sql } from "kysely";
import { describe, expect, it } from "vitest";

import { openNodeSqliteDatabase } from "../../../src/db/node-sqlite-compat.js";
import {
	opensEntryById,
	resourceForMcpTool,
	resourceForRequest,
	resourceLevel,
	tupleLevelFor,
	widenLevel,
} from "../../../src/multisite/fga/enforce.js";
import { FgaEvaluator } from "../../../src/multisite/fga/evaluator.js";
import {
	type FgaTuple,
	formatObject,
	parseObject,
	parseSubject,
} from "../../../src/multisite/fga/model.js";

function makeTuple(object: string, relation: string, subject: string): FgaTuple {
	const o = parseObject(object);
	const s = parseSubject(subject);
	if (!o || !s) throw new Error("bad tuple");
	return { object: o, relation, subject: s };
}

function evaluatorFor(tuples: FgaTuple[]): FgaEvaluator {
	return new FgaEvaluator({
		objectTuples: async (object) =>
			tuples.filter((t) => formatObject(t.object) === formatObject(object)),
		siteOrganization: async () => "org1",
		teamMembers: async () => [],
		teamOrganization: async () => "org1",
		objectsOfType: async () => [],
	});
}

const api = (path: string) => `/_emdash/api/${path}`;

describe("resourceForRequest", () => {
	it("acts on the entry a request names, and on the collection otherwise", () => {
		expect(resourceForRequest("s1", api("content/posts/01E"), "PUT")).toMatchObject({
			object: { type: "entry", id: "s1/posts/01E" },
			request: "write",
		});
		expect(resourceForRequest("s1", api("content/posts/01E/publish"), "POST")).toMatchObject({
			object: { type: "entry", id: "s1/posts/01E" },
			request: "publish",
		});
		expect(resourceForRequest("s1", api("content/posts/01E/review/approve"), "POST")).toMatchObject(
			{
				request: "approve",
			},
		);
		expect(resourceForRequest("s1", api("content/posts"), "GET")).toMatchObject({
			object: { type: "collection", id: "s1/posts" },
			request: "view",
		});
		expect(resourceForRequest("s1", api("content/posts/trash"), "GET")).toMatchObject({
			object: { type: "collection", id: "s1/posts" },
		});
	});

	it("creates in the collection, even when copying an entry", () => {
		expect(resourceForRequest("s1", api("content/posts"), "POST")).toMatchObject({
			object: { type: "collection", id: "s1/posts" },
			request: "create",
		});
		expect(resourceForRequest("s1", api("content/posts/01E/duplicate"), "POST")).toMatchObject({
			object: { type: "collection", id: "s1/posts" },
			request: "create",
		});
	});

	it("ignores everything that isn't content, and malformed names", () => {
		expect(resourceForRequest("s1", api("media"), "POST")).toBeNull();
		expect(resourceForRequest("s1", api("settings"), "GET")).toBeNull();
		expect(resourceForRequest("s1", "/blog/posts", "GET")).toBeNull();
		expect(resourceForRequest("s1", api("content/Posts"), "GET")).toBeNull();
		expect(resourceForRequest("s1", api("content/posts/..%2F01E"), "PUT")).toBeNull();
		expect(resourceForRequest("s1", api("content/posts/%2e%2e"), "PUT")).toBeNull();
	});
});

describe("routes a grant never opens", () => {
	it("leaves plugin editor extension routes to the role check", () => {
		for (const method of ["GET", "POST", "PUT", "DELETE"]) {
			expect(
				resourceForRequest("s1", api("content/posts/01E/plugin-extensions/seo/action/run"), method),
				method,
			).toBeNull();
		}
	});

	it("treats any sub-route it doesn't know as no grant-based access", () => {
		expect(resourceForRequest("s1", api("content/posts/01E/something-new"), "POST")).toBeNull();
		expect(resourceForRequest("s1", api("content/posts/trash/extra"), "GET")).toBeNull();
		for (const sub of ["publish", "threads", "revisions", "review/submit"]) {
			expect(resourceForRequest("s1", api(`content/posts/01E/${sub}`), "POST"), sub).not.toBeNull();
		}
	});
});

describe("terms", () => {
	it("is never opened by a grant, since it changes the whole translation group", () => {
		for (const method of ["GET", "PUT", "POST"]) {
			expect(
				resourceForRequest("s1", api("content/posts/01E/terms/tags"), method),
				method,
			).toBeNull();
		}
	});
});

describe("resourceForMcpTool", () => {
	it("maps content tools to their entry or collection", () => {
		expect(
			resourceForMcpTool("s1", "content_update", { collection: "posts", id: "01E" }),
		).toMatchObject({
			object: { type: "entry", id: "s1/posts/01E" },
			request: "write",
		});
		expect(resourceForMcpTool("s1", "content_list", { collection: "posts" })).toMatchObject({
			object: { type: "collection", id: "s1/posts" },
			request: "view",
		});
		expect(resourceForMcpTool("s1", "schema_list_collections", {})).toBeNull();
		expect(resourceForMcpTool("s1", "content_get", { id: "01E" })).toBeNull();
	});
});

describe("resourceLevel", () => {
	const tuples = [
		makeTuple("entry:s1/posts/01E", "editor", "user:agency"),
		makeTuple("collection:s1/news", "editor", "user:carl"),
		makeTuple("collection:s1/news", "publisher", "user:pat"),
		makeTuple("collection:s1/news", "editor", "user:pat"),
		makeTuple("collection:s1/news", "approver", "user:ana"),
	];
	const fga = evaluatorFor(tuples);
	const level = (user: string, path: string, method: string) => {
		const target = resourceForRequest("s1", api(path), method);
		if (!target) throw new Error("no target");
		return resourceLevel(fga, user, target);
	};

	it("lets an entry editor save that entry only, and never publish it", async () => {
		expect(await level("agency", "content/posts/01E", "PUT")).toBe(Role.EDITOR);
		expect(await level("agency", "content/posts/01E", "GET")).toBe(Role.CONTRIBUTOR);
		expect(await level("agency", "content/posts/01E/publish", "POST")).toBeNull();
		expect(await level("agency", "content/posts/01E", "DELETE")).toBeNull();
		expect(await level("agency", "content/posts/02F", "PUT")).toBeNull();
		expect(await level("agency", "content/posts", "GET")).toBeNull();
		expect(await level("agency", "content/posts", "POST")).toBeNull();
	});

	it("creates drafts as Contributor unless the person may also publish", async () => {
		expect(await level("carl", "content/news", "POST")).toBe(Role.CONTRIBUTOR);
		expect(await level("pat", "content/news", "POST")).toBe(Role.EDITOR);
		expect(await level("pat", "content/news/01E/publish", "POST")).toBe(Role.EDITOR);
		expect(await level("carl", "content/news/01E/publish", "POST")).toBeNull();
	});

	it("lets an approver approve without editing", async () => {
		expect(await level("ana", "content/news/01E/review/approve", "POST")).toBe(Role.EDITOR);
		expect(await level("ana", "content/news/01E", "PUT")).toBeNull();
	});
});

describe("widenLevel and tupleLevelFor", () => {
	it("only ever adds access", () => {
		expect(widenLevel(Role.EDITOR, Role.CONTRIBUTOR)).toBe(Role.EDITOR);
		expect(widenLevel(Role.SUBSCRIBER, Role.EDITOR)).toBe(Role.EDITOR);
		expect(widenLevel(null, Role.CONTRIBUTOR)).toBe(Role.CONTRIBUTOR);
		expect(widenLevel(Role.AUTHOR, null)).toBe(Role.AUTHOR);
		expect(widenLevel(null, null)).toBeNull();
	});

	it("adds nothing when resource access is off, the role is Editor already, or reading fails", async () => {
		const target = () => resourceForRequest("s1", api("content/news/01E"), "PUT");
		const access = {
			siteId: "s1",
			evaluator: () => evaluatorFor([makeTuple("collection:s1/news", "editor", "user:carl")]),
			opensEntry: async () => true,
		};
		expect(await tupleLevelFor(undefined, "carl", Role.SUBSCRIBER, target)).toBeNull();
		expect(await tupleLevelFor(access, "carl", Role.SUBSCRIBER, target)).toBe(Role.EDITOR);
		let evaluated = false;
		const counting = {
			...access,
			evaluator: () => {
				evaluated = true;
				return access.evaluator();
			},
		};
		expect(await tupleLevelFor(counting, "carl", Role.EDITOR, target)).toBeNull();
		expect(evaluated).toBe(false);
		const failing = {
			...access,
			evaluator: () =>
				new FgaEvaluator({
					objectTuples: async () => {
						throw new Error("database down");
					},
					siteOrganization: async () => null,
					teamMembers: async () => [],
					objectsOfType: async () => [],
				}),
		};
		const error = console.error;
		console.error = () => {};
		try {
			expect(await tupleLevelFor(failing, "carl", Role.SUBSCRIBER, target)).toBeNull();
		} finally {
			console.error = error;
		}
	});
});

describe("grants match entries by their exact ID", () => {
	const ULID_ID = "01JABCDEFGHJKMNPQRSTVWXYZ0";

	it("adds nothing when the identifier doesn't open the entry with that ID", async () => {
		const tuples = [makeTuple("entry:s1/news/about", "editor", "user:carl")];
		const asked: string[] = [];
		const access = (opens: boolean) => ({
			siteId: "s1",
			evaluator: () => evaluatorFor(tuples),
			opensEntry: async (collection: string, identifier: string) => {
				asked.push(`${collection}/${identifier}`);
				return opens;
			},
		});
		const target = () => resourceForRequest("s1", api("content/news/about"), "PUT");
		expect(await tupleLevelFor(access(false), "carl", Role.SUBSCRIBER, target)).toBeNull();
		expect(await tupleLevelFor(access(true), "carl", Role.SUBSCRIBER, target)).toBe(Role.EDITOR);
		expect(asked).toEqual(["news/about", "news/about"]);
		// A collection request names no entry, so there is nothing to look up.
		const collection = [makeTuple("collection:s1/news", "editor", "user:carl")];
		asked.length = 0;
		const onCollection = { ...access(false), evaluator: () => evaluatorFor(collection) };
		expect(
			await tupleLevelFor(onCollection, "carl", Role.SUBSCRIBER, () =>
				resourceForRequest("s1", api("content/news"), "POST"),
			),
		).toBe(Role.CONTRIBUTOR);
		expect(asked).toEqual([]);
	});

	it("opens an entry only by an ID no other entry has as its slug", async () => {
		const db = new Kysely<unknown>({
			dialect: new SqliteDialect({ database: openNodeSqliteDatabase(":memory:") }),
		});
		try {
			await sql`CREATE TABLE ec_news (id TEXT PRIMARY KEY, slug TEXT)`.execute(db);
			await sql`INSERT INTO ec_news (id, slug) VALUES
				(${ULID_ID}, 'launch'),
				('legacy-1', 'legacy-post'),
				('about', 'about-us'),
				('team', 'about'),
				('ulid-slug', ${"01JZZZZZZZZZZZZZZZZZZZZZZZ"})`.execute(db);
			expect(await opensEntryById(db, "news", ULID_ID)).toBe(true);
			expect(await opensEntryById(db, "news", "legacy-1")).toBe(true);
			// "about" is an ID, but routes look slugs up first: it opens "team".
			expect(await opensEntryById(db, "news", "about")).toBe(false);
			// A slug alone never matches a grant.
			expect(await opensEntryById(db, "news", "launch")).toBe(false);
			expect(await opensEntryById(db, "news", "01JZZZZZZZZZZZZZZZZZZZZZZZ")).toBe(false);
			expect(await opensEntryById(db, "news", "missing")).toBe(false);
			expect(await opensEntryById(db, "nothing_here", ULID_ID)).toBe(false);
			expect(await opensEntryById(db, "Bad-Name", ULID_ID)).toBe(false);
		} finally {
			await db.destroy();
		}
	});
});

describe("writing below an entry", () => {
	const ENTRY_WRITES = [
		["content/posts/01E/threads", "POST"],
		["content/posts/01E/threads/t1", "PATCH"],
		["content/posts/01E/threads/t1", "DELETE"],
		["content/posts/01E/threads/anchors", "PATCH"],
		["content/posts/01E/threads/t1/comments", "POST"],
		["content/posts/01E/threads/t1/comments/c1", "PATCH"],
		["content/posts/01E/threads/t1/comments/c1", "DELETE"],
		["content/posts/01E/room", "POST"],
		["content/posts/01E/revisions", "POST"],
	] as const;

	it("needs edit for comment threads, the co-editing room and recovery revisions", () => {
		for (const [path, method] of ENTRY_WRITES) {
			expect(resourceForRequest("s1", api(path), method), `${method} ${path}`).toMatchObject({
				object: { type: "entry", id: "s1/posts/01E" },
				request: "edit",
			});
		}
	});

	it("keeps reading them, and asking for a preview link, at view", () => {
		for (const path of [
			"content/posts/01E/threads",
			"content/posts/01E/threads/mentionable",
			"content/posts/01E/revisions",
			"content/posts/01E/revisions/editors",
			"content/posts/01E/compare",
			"content/posts/01E/references/r/children",
		]) {
			expect(resourceForRequest("s1", api(path), "GET")?.request, path).toBe("view");
		}
		expect(resourceForRequest("s1", api("content/posts/01E/preview-url"), "POST")?.request).toBe(
			"view",
		);
	});

	it("doesn't let a view grant raise writes, while an edit grant does", async () => {
		const viewer = [makeTuple("entry:s1/posts/01E", "viewer", "user:u1")];
		const editor = [makeTuple("entry:s1/posts/01E", "editor", "user:u1")];
		const access = (tuples: FgaTuple[]) => ({
			siteId: "s1",
			evaluator: () => evaluatorFor(tuples),
			opensEntry: async () => true,
		});
		for (const [path, method] of ENTRY_WRITES) {
			const target = () => resourceForRequest("s1", api(path), method);
			expect(await tupleLevelFor(access(viewer), "u1", null, target), path).toBeNull();
			expect(await tupleLevelFor(access(editor), "u1", null, target), path).toBe(Role.EDITOR);
		}
		const read = () => resourceForRequest("s1", api("content/posts/01E/threads"), "GET");
		expect(await tupleLevelFor(access(viewer), "u1", null, read)).toBe(Role.CONTRIBUTOR);
	});

	it("leaves a role's own access to them unchanged", async () => {
		const target = () => resourceForRequest("s1", api("content/posts/01E/threads"), "POST");
		const none = { siteId: "s1", evaluator: () => evaluatorFor([]), opensEntry: async () => true };
		const role = await tupleLevelFor(none, "u1", Role.CONTRIBUTOR, target);
		expect(widenLevel(Role.CONTRIBUTOR, role)).toBe(Role.CONTRIBUTOR);
	});
});

describe("creator and deleter", () => {
	async function level(tuples: FgaTuple[], path: string, method: string) {
		const target = resourceForRequest("s1", api(path), method);
		if (!target) throw new Error("no target");
		return resourceLevel(evaluatorFor(tuples), "u1", target);
	}

	it("lets a creator create but not edit, and an editor create", async () => {
		const creator = [makeTuple("collection:s1/posts", "creator", "user:u1")];
		expect(await level(creator, "content/posts", "POST")).toBe(Role.CONTRIBUTOR);
		expect(await level(creator, "content/posts/01E", "PUT")).toBeNull();
		const editor = [makeTuple("collection:s1/posts", "editor", "user:u1")];
		expect(await level(editor, "content/posts", "POST")).toBe(Role.CONTRIBUTOR);
	});

	it("needs publisher or deleter to delete; editor alone can't", async () => {
		const editor = [makeTuple("collection:s1/posts", "editor", "user:u1")];
		expect(await level(editor, "content/posts/01E", "DELETE")).toBeNull();
		const deleter = [makeTuple("entry:s1/posts/01E", "deleter", "user:u1")];
		expect(await level(deleter, "content/posts/01E", "DELETE")).toBe(Role.EDITOR);
		expect(await level(deleter, "content/posts/01E/publish", "POST")).toBeNull();
		const publisher = [makeTuple("collection:s1/posts", "publisher", "user:u1")];
		expect(await level(publisher, "content/posts/01E", "DELETE")).toBe(Role.EDITOR);
	});
});
