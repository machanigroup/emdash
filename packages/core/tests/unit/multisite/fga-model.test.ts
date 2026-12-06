import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
	FGA_MODEL,
	type FgaTuple,
	OBJECT_TYPES,
	formatObject,
	formatSubject,
	parseObject,
	hasRelation,
	parseSubject,
	RELATION_NAMES,
	rewritesOf,
	siteOf,
	tupleProblem,
} from "../../../src/multisite/fga/model.js";

const DSL = readFileSync(
	fileURLToPath(new URL("../../../src/multisite/fga/model.fga", import.meta.url)),
	"utf8",
);

/** Reads the DSL into the same shape as FGA_MODEL, enough for this model. */
function parseDsl(source: string): Record<string, Record<string, unknown[]>> {
	const model: Record<string, Record<string, unknown[]>> = {};
	let current: Record<string, unknown[]> | null = null;
	for (const raw of source.split("\n")) {
		const line = raw.trim();
		const type = /^type (\w+)$/.exec(line);
		if (type?.[1]) {
			current = {};
			model[type[1]] = current;
			continue;
		}
		const define = /^define (\w+): (.+)$/.exec(line);
		if (!define?.[1] || !define[2] || !current) continue;
		current[define[1]] = define[2].split(" or ").map((part) => {
			const direct = /^\[(.+)\]$/.exec(part);
			if (direct?.[1]) return { kind: "direct", types: direct[1].split(", ") };
			const from = /^(\w+) from (\w+)$/.exec(part);
			if (from) return { kind: "from", tupleset: from[2], relation: from[1] };
			return { kind: "computed", relation: part };
		});
	}
	return model;
}

const SITE = "01SITE";

function tuple(object: string, relation: string, subject: string): FgaTuple {
	const parsedObject = parseObject(object);
	const parsedSubject = parseSubject(subject);
	if (!parsedObject || !parsedSubject) throw new Error(`bad tuple ${object} ${subject}`);
	return { object: parsedObject, relation, subject: parsedSubject };
}

describe("FGA model", () => {
	it("is the same as model.fga", () => {
		expect(parseDsl(DSL)).toEqual(JSON.parse(JSON.stringify(FGA_MODEL)));
	});

	it("names only relations and types the model defines", () => {
		for (const type of OBJECT_TYPES) {
			for (const [relation, rewrites] of Object.entries(FGA_MODEL[type])) {
				for (const rewrite of rewrites) {
					if (rewrite.kind === "computed") {
						expect(FGA_MODEL[type][rewrite.relation], `${type}#${relation}`).toBeDefined();
					}
					if (rewrite.kind === "from") {
						const tupleset = FGA_MODEL[type][rewrite.tupleset];
						expect(tupleset, `${type}#${relation}`).toBeDefined();
						for (const rw of tupleset ?? []) {
							if (rw.kind !== "direct") continue;
							for (const parent of rw.types) {
								expect(
									Object.keys(FGA_MODEL[parent as keyof typeof FGA_MODEL]),
									`${parent} from ${type}#${relation}`,
								).toContain(rewrite.relation);
							}
						}
					}
					if (rewrite.kind === "direct") {
						for (const subject of rewrite.types) {
							const [subjectType, subjectRelation] = subject.split("#");
							expect(OBJECT_TYPES).toContain(subjectType);
							if (subjectRelation) {
								expect(
									FGA_MODEL[subjectType as keyof typeof FGA_MODEL][subjectRelation],
								).toBeDefined();
							}
						}
					}
				}
			}
		}
	});
});

describe("object ids", () => {
	it("parses and formats objects and usersets", () => {
		expect(parseObject(`collection:${SITE}/posts`)).toEqual({
			type: "collection",
			id: `${SITE}/posts`,
		});
		expect(parseSubject("team:01TEAM#member")).toEqual({
			type: "team",
			id: "01TEAM",
			relation: "member",
		});
		expect(formatSubject({ type: "team", id: "01TEAM", relation: "member" })).toBe(
			"team:01TEAM#member",
		);
		expect(formatObject({ type: "entry", id: `${SITE}/posts/01E` })).toBe(
			`entry:${SITE}/posts/01E`,
		);
	});

	it("refuses malformed ids", () => {
		for (const value of [
			"collection:posts",
			"collection:01SITE/posts/extra",
			"entry:01SITE/posts",
			"site:",
			"site:../x",
			"site:a b",
			"widget:1",
			":1",
			"site:01SITE/..",
			"collection:01SITE/%2e%2e",
		]) {
			expect(parseObject(value), value).toBeNull();
		}
		expect(parseSubject("team:01TEAM#Member")).toBeNull();
		expect(parseSubject("team:01TEAM#")).toBeNull();
	});

	it("finds the site an object belongs to from its id", () => {
		expect(siteOf({ type: "entry", id: `${SITE}/posts/01E` })).toBe(SITE);
		expect(siteOf({ type: "site", id: SITE })).toBe(SITE);
		expect(siteOf({ type: "organization", id: "01ORG" })).toBeNull();
		expect(siteOf({ type: "team", id: "01TEAM" })).toBeNull();
	});
});

describe("tupleProblem", () => {
	it("allows grants the model defines", () => {
		for (const [object, relation, subject] of [
			[`collection:${SITE}/posts`, "editor", "user:u1"],
			[`collection:${SITE}/posts`, "approver", "team:t1#member"],
			[`entry:${SITE}/posts/01E`, "owner", "user:u1"],
			[`entry:${SITE}/posts/01E`, "parent", `folder:${SITE}/campaign`],
			[`folder:${SITE}/campaign`, "parent", `collection:${SITE}/posts`],
			["organization:01ORG", "admin", "user:u1"],
			[`site:${SITE}`, "viewer", "team:t1#member"],
			[`media_folder:${SITE}/blog`, "uploader", "user:u1"],
		] as const) {
			expect(
				tupleProblem(tuple(object, relation, subject)),
				`${object}#${relation}@${subject}`,
			).toBeNull();
		}
	});

	it("refuses relations the model doesn't define or doesn't allow for the subject", () => {
		expect(tupleProblem(tuple(`collection:${SITE}/posts`, "owner", "user:u1"))).toMatch(
			/no relation/,
		);
		expect(tupleProblem(tuple(`entry:${SITE}/posts/01E`, "owner", "team:t1#member"))).toMatch(
			/can't hold/,
		);
		expect(tupleProblem(tuple(`collection:${SITE}/posts`, "editor", "site:x"))).toMatch(
			/can't hold/,
		);
		expect(tupleProblem(tuple(`collection:${SITE}/posts`, "editor", "team:t1#admin"))).toMatch(
			/no relation/,
		);
		expect(
			tupleProblem(tuple(`collection:${SITE}/posts`, "editor", `site:${SITE}#editor`)),
		).toMatch(/can't hold/);
	});

	it("refuses derived relations, so nobody can move a resource into another site or organization", () => {
		expect(tupleProblem(tuple(`site:${SITE}`, "organization", "organization:01OTHER"))).toMatch(
			/follows/,
		);
		expect(tupleProblem(tuple(`collection:${SITE}/posts`, "site", "site:01OTHER"))).toMatch(
			/follows/,
		);
		expect(tupleProblem(tuple(`media_folder:${SITE}/blog`, "site", "site:01OTHER"))).toMatch(
			/follows/,
		);
		expect(
			tupleProblem(tuple(`entry:${SITE}/posts/01E`, "parent", `collection:${SITE}/news`)),
		).toMatch(/follows/);
		expect(tupleProblem(tuple("team:01TEAM", "member", "user:u1"))).toMatch(/team/);
	});

	it("keeps parents in the same site", () => {
		expect(
			tupleProblem(tuple(`entry:${SITE}/posts/01E`, "parent", "folder:01OTHER/campaign")),
		).toMatch(/same site/);
		expect(tupleProblem(tuple(`folder:${SITE}/a`, "parent", "collection:01OTHER/posts"))).toMatch(
			/same site/,
		);
		expect(tupleProblem(tuple(`folder:${SITE}/a`, "parent", `folder:${SITE}/a`))).toMatch(
			/own parent/,
		);
	});
});

describe("relation names", () => {
	it("never reads relations off the prototype", () => {
		for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
			expect(hasRelation("collection", name), name).toBe(false);
			expect(rewritesOf("entry", name), name).toBeUndefined();
			expect(RELATION_NAMES.has(name), name).toBe(false);
			expect(() => tupleProblem(tuple(`collection:${SITE}/posts`, name, "user:u1"))).not.toThrow();
			expect(tupleProblem(tuple(`collection:${SITE}/posts`, name, "user:u1"))).toMatch(
				/no relation/,
			);
		}
		expect(() =>
			tupleProblem({
				object: { type: "collection", id: `${SITE}/posts` },
				relation: "editor",
				subject: { type: "team", id: "t1", relation: "constructor" },
			}),
		).not.toThrow();
	});

	it("defines creator and deleter, so create-only and delete-only access can be granted exactly", () => {
		expect(tupleProblem(tuple(`collection:${SITE}/posts`, "creator", "user:u1"))).toBeNull();
		expect(tupleProblem(tuple(`collection:${SITE}/posts`, "deleter", "team:t1#member"))).toBeNull();
		expect(tupleProblem(tuple(`folder:${SITE}/campaign`, "deleter", "user:u1"))).toBeNull();
		expect(tupleProblem(tuple(`entry:${SITE}/posts/01E`, "deleter", "user:u1"))).toBeNull();
		expect(RELATION_NAMES.has("creator")).toBe(true);
		expect(RELATION_NAMES.has("deleter")).toBe(true);
	});
});
