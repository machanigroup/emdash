/**
 * llms.txt Handlers
 *
 * Data for the generated `/llms.txt` and `/llms-full.txt`: the entries the
 * sitemap lists, with a title, a description and, for the full file, the
 * text of their rich text fields.
 */

import { sql, type Kysely } from "kysely";

import type { Database } from "../../database/types.js";
import { validateIdentifier } from "../../database/validate.js";
import type { ApiResult } from "../types.js";
import { indexableRows } from "./seo.js";

/** Entries listed per collection in `/llms.txt`. */
export const LLMS_TXT_LIMIT = 500;
/** Entries listed per collection in `/llms-full.txt`, which carries their text. */
export const LLMS_FULL_TXT_LIMIT = 200;

const DESCRIPTION_FIELDS = ["excerpt", "description", "summary"];
const TEXT_FIELD_TYPES = new Set(["string", "text"]);

export interface LlmsEntry {
	id: string;
	slug: string | null;
	publishedAt: string | null;
	locale: string;
	title: string;
	description: string | null;
	/** Plain text of the entry's rich text fields (full file only). */
	text: string | null;
}

export interface LlmsCollection {
	collection: string;
	label: string;
	urlPattern: string | null;
	entries: LlmsEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

const HEADING_STYLE_RE = /^h([1-6])$/;

/** Markdown-ish plain text of a Portable Text value: headings, list items and paragraphs. */
export function portableTextToPlainText(value: unknown): string {
	let blocks: unknown = value;
	if (typeof blocks === "string") {
		try {
			blocks = JSON.parse(blocks);
		} catch {
			return "";
		}
	}
	if (!Array.isArray(blocks)) return "";
	const lines: string[] = [];
	for (const block of blocks) {
		if (!isRecord(block)) continue;
		const { _type, children, style, listItem } = block;
		if (_type !== "block" || !Array.isArray(children)) continue;
		const text = children
			.map((child) => (isRecord(child) && typeof child.text === "string" ? child.text : ""))
			.join("")
			.trim();
		if (!text) continue;
		const heading = typeof style === "string" ? HEADING_STYLE_RE.exec(style) : null;
		if (heading) lines.push(`${"#".repeat(Math.min(6, Number(heading[1]) + 2))} ${text}`);
		else if (listItem) lines.push(`- ${text}`);
		else lines.push(text);
	}
	return lines.join("\n\n");
}

/**
 * The entries of every collection in the sitemap (SEO enabled, routable),
 * newest first, that are published and neither hidden from search engines
 * nor left out of the sitemap.
 */
export async function handleLlmsData(
	db: Kysely<Database>,
	options: { full?: boolean; limit?: number } = {},
): Promise<ApiResult<{ collections: LlmsCollection[] }>> {
	const full = options.full === true;
	const limit = options.limit ?? (full ? LLMS_FULL_TXT_LIMIT : LLMS_TXT_LIMIT);
	try {
		const collections = await db
			.selectFrom("_emdash_collections")
			.select(["id", "slug", "label", "url_pattern", "title_field"])
			.where("has_seo", "=", 1)
			.where("routable", "=", 1)
			.orderBy("slug")
			.execute();
		const result: LlmsCollection[] = [];

		for (const col of collections) {
			try {
				validateIdentifier(col.slug, "collection slug");
				const fields = await db
					.selectFrom("_emdash_fields")
					.select(["slug", "type"])
					.where("collection_id", "=", col.id)
					.orderBy("sort_order")
					.execute();
				const usable = fields.filter((f) => {
					try {
						validateIdentifier(f.slug, "field slug");
						return true;
					} catch {
						return false;
					}
				});
				const textField = (slug: string | null) =>
					slug ? usable.find((f) => f.slug === slug && TEXT_FIELD_TYPES.has(f.type)) : undefined;
				const titleField = textField(col.title_field) ?? textField("title") ?? textField("name");
				const descriptionField = DESCRIPTION_FIELDS.map(textField).find(Boolean);
				const richFields = full ? usable.filter((f) => f.type === "portableText") : [];

				const columns = [
					titleField ? sql`, ${sql.ref(`c.${titleField.slug}`)} AS _llms_title` : sql``,
					descriptionField
						? sql`, ${sql.ref(`c.${descriptionField.slug}`)} AS _llms_description`
						: sql``,
					...richFields.map((f) => sql`, ${sql.ref(`c.${f.slug}`)}`),
				];
				const rows = await sql<Record<string, unknown>>`
					SELECT c.id, c.slug, c.locale, c.published_at, s.seo_title, s.seo_description
						${sql.join(columns, sql``)}
					${indexableRows(col.slug)}
					ORDER BY c.published_at DESC, c.id
					LIMIT ${limit}
				`.execute(db);

				const entries = rows.rows.map((row): LlmsEntry => {
					const id = str(row.id) ?? "";
					const slug = str(row.slug);
					const text = richFields
						.map((f) => portableTextToPlainText(row[f.slug]))
						.filter(Boolean)
						.join("\n\n");
					return {
						id,
						slug,
						publishedAt: str(row.published_at),
						locale: str(row.locale) ?? "",
						title: str(row.seo_title) ?? str(row._llms_title) ?? slug ?? id,
						description: str(row.seo_description) ?? str(row._llms_description),
						text: full ? text || null : null,
					};
				});
				if (entries.length === 0) continue;
				result.push({
					collection: col.slug,
					label: col.label,
					urlPattern: col.url_pattern,
					entries,
				});
			} catch (err) {
				console.error(`[LLMS_TXT] Failed to read collection "${col.slug}":`, err);
			}
		}

		return { success: true, data: { collections: result } };
	} catch (error) {
		console.error("[LLMS_TXT_ERROR]", error);
		return {
			success: false,
			error: { code: "LLMS_TXT_ERROR", message: "Failed to generate llms.txt data" },
		};
	}
}
