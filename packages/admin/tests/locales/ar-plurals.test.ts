/**
 * Arabic plural forms in the admin catalog: every ICU plural in an
 * Arabic translation must use Arabic's CLDR categories (zero, one, two,
 * few, many, other), define all six, and keep the placeholders and tag
 * components of its source message. "#" may appear in any form, and
 * untranslated (empty) entries are skipped because they fall back to
 * the source text.
 */

import { compileMessage } from "@lingui/message-utils/compileMessage";
import { describe, expect, test } from "vitest";

import catalog from "../../src/locales/ar/messages.po?raw";

const ARABIC_CATEGORIES = ["zero", "one", "two", "few", "many", "other"];
const EXACT_SELECTOR = /^\d+$/;

type Compiled = ReturnType<typeof compileMessage>;
type Token = Compiled extends (infer T)[] ? T : never;

interface Entry {
	msgid: string;
	msgstr: string;
}

function unquote(line: string): string {
	return JSON.parse(line) as string;
}

function parseCatalog(source: string): Entry[] {
	const entries: Entry[] = [];
	let current: Partial<Record<"msgid" | "msgstr", string>> = {};
	let field: "msgid" | "msgstr" | null = null;
	const flush = () => {
		if (current.msgid !== undefined && current.msgstr !== undefined) {
			entries.push({ msgid: current.msgid, msgstr: current.msgstr });
		}
		current = {};
		field = null;
	};
	for (const raw of source.split("\n")) {
		const line = raw.trim();
		if (line === "") {
			flush();
		} else if (line.startsWith("msgid ")) {
			field = "msgid";
			current.msgid = unquote(line.slice(6));
		} else if (line.startsWith("msgstr ")) {
			field = "msgstr";
			current.msgstr = unquote(line.slice(7));
		} else if (line.startsWith('"') && field) {
			current[field] = (current[field] ?? "") + unquote(line);
		} else if (!line.startsWith("#")) {
			field = null;
		}
	}
	flush();
	return entries.filter((entry) => entry.msgid !== "");
}

interface PluralNode {
	name: string;
	categories: string[];
}

function walk(message: Compiled, plurals: PluralNode[], names: Set<string>): void {
	if (typeof message === "string") return;
	for (const token of message as Token[]) {
		if (!Array.isArray(token)) continue;
		const [name, type, forms] = token as [string, string?, Record<string, Compiled>?];
		names.add(name);
		if (!forms) continue;
		if (type === "plural") {
			plurals.push({ name, categories: Object.keys(forms).filter((key) => key !== "offset") });
		}
		for (const [key, form] of Object.entries(forms)) {
			if (key !== "offset") walk(form, plurals, names);
		}
	}
}

function analyse(message: string) {
	const plurals: PluralNode[] = [];
	const names = new Set<string>();
	walk(compileMessage(message), plurals, names);
	const tags = new Set(Array.from(message.matchAll(/<\/?([\w-]+)\s*\/?>/g), (match) => match[1]));
	return { plurals, names, tags };
}

const pluralEntries = parseCatalog(catalog).filter(
	(entry) => entry.msgstr !== "" && analyse(entry.msgid).plurals.length > 0,
);

describe("Arabic catalog plural forms", () => {
	test("the catalog has translated plural messages", () => {
		expect(pluralEntries.length).toBeGreaterThan(0);
	});

	test("every plural uses only Arabic categories and defines all six", () => {
		const problems: string[] = [];
		for (const { msgid, msgstr } of pluralEntries) {
			for (const { name, categories } of analyse(msgstr).plurals) {
				const named = categories.filter((key) => !EXACT_SELECTOR.test(key));
				const invalid = named.filter((key) => !ARABIC_CATEGORIES.includes(key));
				const missing = ARABIC_CATEGORIES.filter((key) => !named.includes(key));
				if (invalid.length > 0 || missing.length > 0) {
					problems.push(
						`${msgid} -> {${name}}: invalid [${invalid.join(", ")}], missing [${missing.join(", ")}]`,
					);
				}
			}
		}
		expect(problems).toEqual([]);
	});

	test("every translation keeps the placeholders and tags of its source", () => {
		const problems: string[] = [];
		for (const { msgid, msgstr } of pluralEntries) {
			const source = analyse(msgid);
			const target = analyse(msgstr);
			const lostNames = [...source.names].filter((name) => !target.names.has(name));
			const lostTags = [...source.tags].filter((tag) => !target.tags.has(tag));
			if (lostNames.length > 0 || lostTags.length > 0) {
				problems.push(
					`${msgid}: placeholders [${lostNames.join(", ")}], tags [${lostTags.join(", ")}]`,
				);
			}
		}
		expect(problems).toEqual([]);
	});
});
