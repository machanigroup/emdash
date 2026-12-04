/**
 * llms.txt
 *
 * Renders `/llms.txt` (llmstxt.org) and `/llms-full.txt` from the site
 * settings and the entries the sitemap lists.
 */

import type { LlmsCollection } from "../api/handlers/llms.js";

export interface LlmsTxtOptions {
	/** Site title, the file's heading. */
	title?: string;
	/** Site tagline, the summary under the heading. */
	tagline?: string;
	/** Custom llms.txt content from the SEO settings. Replaces the generated index. */
	custom?: string;
	collections: LlmsCollection[];
	/** Absolute URL of an entry, or null when the site has no route for it. */
	resolveUrl: (
		collection: LlmsCollection,
		entry: LlmsCollection["entries"][number],
	) => Promise<string | null>;
	/** Add each entry's text after the index (`/llms-full.txt`). */
	full?: boolean;
}

const NEWLINES_RE = /\s*\n\s*/g;

function oneLine(text: string): string {
	return text.replace(NEWLINES_RE, " ").trim();
}

/**
 * The llms.txt for a site. Without custom content: the site title, its
 * tagline, and a section per collection linking each entry with its
 * description. The full version follows the index with each entry's text.
 */
export async function buildLlmsTxt(options: LlmsTxtOptions): Promise<string> {
	const { collections, resolveUrl, full } = options;
	const lines: string[] = [];
	if (options.custom?.trim()) {
		lines.push(options.custom.trimEnd(), "");
	} else {
		lines.push(`# ${oneLine(options.title || "Site")}`, "");
		if (options.tagline?.trim()) lines.push(`> ${oneLine(options.tagline)}`, "");
	}

	const resolved = [];
	for (const collection of collections) {
		const entries = [];
		for (const entry of collection.entries) {
			const url = await resolveUrl(collection, entry);
			if (url) entries.push({ entry, url });
		}
		if (entries.length > 0) resolved.push({ collection, entries });
	}

	if (!options.custom?.trim()) {
		for (const { collection, entries } of resolved) {
			lines.push(`## ${oneLine(collection.label)}`, "");
			for (const { entry, url } of entries) {
				const description = entry.description ? `: ${oneLine(entry.description)}` : "";
				lines.push(`- [${oneLine(entry.title)}](${url})${description}`);
			}
			lines.push("");
		}
	}

	if (full) {
		for (const { collection, entries } of resolved) {
			lines.push(`## ${oneLine(collection.label)}`, "");
			for (const { entry, url } of entries) {
				lines.push(`### ${oneLine(entry.title)}`, "", `URL: ${url}`, "");
				if (entry.description) lines.push(oneLine(entry.description), "");
				if (entry.text) lines.push(entry.text, "");
			}
		}
	}

	return `${lines.join("\n").trimEnd()}\n`;
}
