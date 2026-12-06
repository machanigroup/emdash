import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
	FgaEvaluator,
	type FgaTupleReader,
	MAX_CHECK_DEPTH,
} from "../../../src/multisite/fga/evaluator.js";
import {
	type FgaObject,
	type FgaTuple,
	formatObject,
	type ObjectType,
	parseObject,
	parseSubject,
} from "../../../src/multisite/fga/model.js";

interface YamlTuple {
	user: string;
	relation: string;
	object: string;
}

interface ModelTests {
	tuples: YamlTuple[];
	tests: Array<{
		name: string;
		check: Array<{ user: string; object: string; assertions: Record<string, boolean> }>;
		list_objects: Array<{ user: string; type: string; assertions: Record<string, string[]> }>;
	}>;
}

/** The model tests file is JSON, which is valid YAML, under a few comment lines. */
function readModelTests(): ModelTests {
	const source = readFileSync(
		fileURLToPath(new URL("../../../src/multisite/fga/model.fga.yaml", import.meta.url)),
		"utf8",
	);
	const body = source
		.split("\n")
		.filter((line) => !line.startsWith("#"))
		.join("\n");
	return JSON.parse(body.replace(/,(\s*[\]}])/g, "$1")) as ModelTests;
}

function toTuple(raw: YamlTuple): FgaTuple {
	const object = parseObject(raw.object);
	const subject = parseSubject(raw.user);
	if (!object || !subject) throw new Error(`bad tuple ${JSON.stringify(raw)}`);
	return { object, relation: raw.relation, subject };
}

function userId(user: string): string {
	return user.slice("user:".length);
}

/**
 * A reader over a fixed list of tuples, counting reads. Derived relations in
 * the list (a site's organization, team members) feed the reader's lookups,
 * as the control plane's tables do; the evaluator ignores them as stored
 * tuples.
 */
function memoryReader(tuples: FgaTuple[], orgId = "org1") {
	const reads = { objectTuples: 0, siteOrganization: 0, teamMembers: 0, teamOrganization: 0 };
	const reader: FgaTupleReader = {
		objectTuples: async (object) => {
			reads.objectTuples++;
			return tuples.filter((tuple) => formatObject(tuple.object) === formatObject(object));
		},
		siteOrganization: async (siteId) => {
			reads.siteOrganization++;
			return (
				tuples.find(
					(tuple) =>
						tuple.object.type === "site" &&
						tuple.object.id === siteId &&
						tuple.relation === "organization",
				)?.subject.id ?? null
			);
		},
		teamMembers: async (teamId) => {
			reads.teamMembers++;
			return tuples
				.filter(
					(tuple) =>
						tuple.object.type === "team" &&
						tuple.object.id === teamId &&
						tuple.relation === "member",
				)
				.map((tuple) => tuple.subject.id);
		},
		teamOrganization: async () => {
			reads.teamOrganization++;
			return orgId;
		},
		objectsOfType: async (org, type: ObjectType) => {
			if (org !== orgId) return [];
			const ids = new Set<string>();
			for (const tuple of tuples) {
				if (tuple.object.type === type) ids.add(tuple.object.id);
				if (tuple.subject.type === type) ids.add(tuple.subject.id);
			}
			return [...ids];
		},
	};
	return { reader, reads };
}

const modelTests = readModelTests();
const baseTuples = modelTests.tuples.map(toTuple);

describe("model.fga.yaml", () => {
	for (const test of modelTests.tests) {
		describe(test.name, () => {
			for (const check of test.check) {
				for (const [relation, expected] of Object.entries(check.assertions)) {
					it(`${check.user} ${expected ? "is" : "is not"} ${relation} of ${check.object}`, async () => {
						const object = parseObject(check.object);
						if (!object) throw new Error(`bad object ${check.object}`);
						const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
						expect(await evaluator.check(userId(check.user), relation, object)).toBe(expected);
					});
				}
			}
			for (const list of test.list_objects) {
				for (const [relation, expected] of Object.entries(list.assertions)) {
					it(`lists the ${list.type} objects ${list.user} is ${relation} of`, async () => {
						const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
						const objects = await evaluator.listObjects(
							userId(list.user),
							relation,
							list.type as ObjectType,
							{ orgId: "org1" },
						);
						expect(objects.map(formatObject)).toEqual(expected);
					});
				}
			}
		});
	}
});

function makeTuple(object: string, relation: string, subject: string): FgaTuple {
	return toTuple({ object, relation, user: subject });
}

const posts: FgaObject = { type: "collection", id: "site1/posts" };
const entry: FgaObject = { type: "entry", id: "site1/posts/e1" };

describe("FgaEvaluator", () => {
	it("explains an answer with the path through the tuples", async () => {
		const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
		expect(await evaluator.explain("wendy", "viewer", entry)).toEqual({
			allowed: true,
			path: [
				"entry:site1/posts/e1#viewer",
				"collection:site1/posts#viewer",
				"site:site1#viewer",
				"organization:org1#member",
				"team:writers#member",
				"user:wendy",
			],
		});
		expect(await evaluator.explain("stranger", "viewer", entry)).toEqual({
			allowed: false,
			path: [],
		});
	});

	it("denies unknown relations, malformed objects and empty users", async () => {
		const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
		expect(await evaluator.check("olga", "superuser", { type: "site", id: "site1" })).toBe(false);
		expect(await evaluator.check("olga", "admin", { type: "site", id: "site1/../x" })).toBe(false);
		expect(await evaluator.check("olga", "admin", { type: "widget" as ObjectType, id: "x" })).toBe(
			false,
		);
		expect(await evaluator.check("", "viewer", entry)).toBe(false);
	});

	it("denies everything with no tuples", async () => {
		const evaluator = new FgaEvaluator(memoryReader([]).reader);
		for (const relation of ["owner", "editor", "publisher", "approver", "viewer"]) {
			expect(await evaluator.check("anyone", relation, entry)).toBe(false);
		}
	});

	it("stops on a cycle of folders and denies", async () => {
		const tuples = [
			makeTuple("folder:site1/a", "parent", "folder:site1/b"),
			makeTuple("folder:site1/b", "parent", "folder:site1/a"),
			makeTuple("entry:site1/posts/e9", "parent", "folder:site1/a"),
		];
		const evaluator = new FgaEvaluator(memoryReader(tuples).reader);
		expect(await evaluator.check("u1", "editor", { type: "entry", id: "site1/posts/e9" })).toBe(
			false,
		);
	});

	it("still finds access past a cycle", async () => {
		const tuples = [
			makeTuple("folder:site1/a", "parent", "folder:site1/b"),
			makeTuple("folder:site1/b", "parent", "folder:site1/a"),
			makeTuple("folder:site1/b", "parent", "collection:site1/posts"),
			makeTuple("collection:site1/posts", "editor", "user:u1"),
			makeTuple("entry:site1/posts/e9", "parent", "folder:site1/a"),
		];
		const evaluator = new FgaEvaluator(memoryReader(tuples).reader);
		expect(await evaluator.check("u1", "editor", { type: "folder", id: "site1/a" })).toBe(true);
		expect(await evaluator.check("u1", "editor", { type: "entry", id: "site1/posts/e9" })).toBe(
			true,
		);
	});

	it("denies a chain deeper than the limit", async () => {
		const tuples: FgaTuple[] = [makeTuple("folder:site1/f0", "editor", "user:u1")];
		for (let i = 1; i <= 10; i++) {
			tuples.push(makeTuple(`folder:site1/f${i}`, "parent", `folder:site1/f${i - 1}`));
		}
		const deep: FgaObject = { type: "folder", id: "site1/f10" };
		expect(await new FgaEvaluator(memoryReader(tuples).reader).check("u1", "editor", deep)).toBe(
			true,
		);
		expect(await new FgaEvaluator(memoryReader(tuples).reader, 5).check("u1", "editor", deep)).toBe(
			false,
		);
	});

	it("ignores stored tuples that would be refused on write", async () => {
		const forged = [
			makeTuple("organization:evil", "admin", "user:mallory"),
			makeTuple("site:site1", "organization", "organization:evil"),
			makeTuple("collection:site1/posts", "site", "site:site9"),
			makeTuple("site:site9", "admin", "user:mallory"),
			makeTuple("entry:site1/posts/e1", "parent", "collection:site1/news"),
			makeTuple("collection:site1/news", "editor", "user:mallory"),
			makeTuple("entry:site1/posts/e1", "parent", "folder:site9/f"),
			makeTuple("folder:site9/f", "editor", "user:mallory"),
		];
		const tuples = [
			...forged,
			makeTuple("site:site1", "organization", "organization:org1"),
			makeTuple("site:site9", "organization", "organization:evil"),
		];
		const reader = memoryReader(tuples).reader;
		// The site's real organization comes from the control plane, not a stored tuple.
		reader.siteOrganization = async (siteId) => (siteId === "site1" ? "org1" : "evil");
		const evaluator = new FgaEvaluator(reader);
		for (const relation of ["editor", "publisher", "viewer"]) {
			expect(await evaluator.check("mallory", relation, entry), relation).toBe(false);
		}
		expect(await evaluator.check("mallory", "admin", { type: "site", id: "site1" })).toBe(false);
	});

	it("reads team members from the team, not from stored tuples", async () => {
		const tuples = [makeTuple("collection:site1/posts", "editor", "team:news#member")];
		const reader = memoryReader(tuples).reader;
		reader.teamMembers = async (teamId) => (teamId === "news" ? ["nina"] : []);
		reader.siteOrganization = async () => "org1";
		const evaluator = new FgaEvaluator(reader);
		expect(await evaluator.check("nina", "editor", posts)).toBe(true);
		expect(await evaluator.check("mallory", "editor", posts)).toBe(false);
	});

	it("reads each object's tuples once per evaluator", async () => {
		const { reader, reads } = memoryReader(baseTuples);
		const evaluator = new FgaEvaluator(reader);
		await evaluator.check("carl", "editor", entry);
		const first = reads.objectTuples;
		expect(first).toBeGreaterThan(0);
		await evaluator.check("carl", "editor", entry);
		await evaluator.check("carl", "viewer", entry);
		await evaluator.check("carl", "editor", { type: "entry", id: "site1/posts/e2" });
		expect(reads.objectTuples).toBeLessThanOrEqual(first + 3);
		const before = reads.objectTuples;
		await evaluator.check("olga", "editor", entry);
		await evaluator.check("olga", "editor", entry);
		expect(reads.siteOrganization).toBe(1);
		expect(reads.objectTuples - before).toBeLessThanOrEqual(2);
	});

	it("doesn't let one person's answer leak to another through the cache", async () => {
		const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
		expect(await evaluator.check("carl", "editor", entry)).toBe(true);
		expect(await evaluator.check("pat", "editor", entry)).toBe(false);
		expect(await evaluator.check("carl", "editor", entry)).toBe(true);
	});

	it("lists candidates passed in as well as objects named in tuples", async () => {
		const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
		const objects = await evaluator.listObjects("carl", "editor", "entry", {
			orgId: "org1",
			candidates: ["site1/posts/e7", "site1/news/n8", "not/valid"],
		});
		expect(objects.map(formatObject)).toEqual([
			"entry:site1/posts/e1",
			"entry:site1/posts/e2",
			"entry:site1/posts/e7",
		]);
		expect(await evaluator.listObjects("carl", "editor", "entry", { orgId: "other" })).toEqual([]);
	});

	it("ignores team usersets of another organization", async () => {
		const tuples = [
			makeTuple("site:site1", "organization", "organization:org1"),
			makeTuple("collection:site1/posts", "editor", "team:foreign#member"),
			makeTuple("organization:org1", "admin", "team:foreign#member"),
			makeTuple("collection:site1/posts", "viewer", "team:news#member"),
		];
		const reader = memoryReader(tuples).reader;
		reader.teamMembers = async (teamId) => (teamId === "foreign" ? ["mallory"] : ["nina"]);
		reader.teamOrganization = async (teamId) => (teamId === "foreign" ? "org2" : "org1");
		const evaluator = new FgaEvaluator(reader);
		expect(await evaluator.check("mallory", "editor", posts)).toBe(false);
		expect(await evaluator.check("mallory", "viewer", posts)).toBe(false);
		expect(await evaluator.check("mallory", "admin", { type: "organization", id: "org1" })).toBe(
			false,
		);
		expect(await evaluator.check("nina", "viewer", posts)).toBe(true);
	});

	it("never reads relations off the prototype", async () => {
		const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader);
		for (const relation of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
			await expect(evaluator.check("carl", relation, posts), relation).resolves.toBe(false);
		}
	});

	it("walks a dense web of parent cycles once and denies", async () => {
		const tuples: FgaTuple[] = [];
		const size = 10;
		for (let i = 0; i < size; i++) {
			for (let j = 0; j < size; j++) {
				if (i !== j) tuples.push(makeTuple(`folder:site1/f${i}`, "parent", `folder:site1/f${j}`));
			}
		}
		tuples.push(makeTuple("entry:site1/posts/e1", "parent", "folder:site1/f0"));
		const { reader, reads } = memoryReader(tuples);
		const evaluator = new FgaEvaluator(reader);
		const started = Date.now();
		for (const relation of ["viewer", "editor", "publisher", "approver", "deleter"]) {
			expect(
				await evaluator.check("u1", relation, { type: "entry", id: "site1/posts/e1" }),
				relation,
			).toBe(false);
		}
		expect(Date.now() - started).toBeLessThan(2000);
		expect(reads.objectTuples).toBeLessThanOrEqual(size + 3);
	});

	it("denies once its lookup budget is spent", async () => {
		const evaluator = new FgaEvaluator(memoryReader(baseTuples).reader, MAX_CHECK_DEPTH, 2);
		expect(await evaluator.check("carl", "editor", entry)).toBe(false);
	});
});
