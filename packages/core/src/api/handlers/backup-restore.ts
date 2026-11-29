/**
 * Restoring a site's entries from a backup file made by `generateBackupJson`.
 *
 * A restore makes each collection in the backup match it: entries missing from
 * the site are added, entries that differ are overwritten, and entries the
 * backup doesn't have are moved to the trash. The entries' revisions, SEO
 * fields and taxonomy assignments come back with them, and taxonomy terms in
 * the backup are added or updated. Collection schemas, menus, widgets,
 * settings, media rows and files, users, and collections the backup doesn't
 * contain are left as they are.
 *
 * The file is never stored: the preview and the restore each read it from
 * the request, and the restore must name the digest the preview reported.
 */

import type { Kysely } from "kysely";
import { sql } from "kysely";
import { z } from "zod";

import { listTableColumns } from "../../database/dialect-helpers.js";
import { AuditRepository } from "../../database/repositories/audit.js";
import { OptionsRepository } from "../../database/repositories/options.js";
import { withTransaction } from "../../database/transaction.js";
import type { Database } from "../../database/types.js";
import { markContentMediaUsageCollectionStaleSafely } from "../../media/usage/schema-invalidation.js";
import {
	invalidateCollectionCache,
	invalidateTaxonomyObjectCache,
} from "../../object-cache/index.js";
import type { Storage } from "../../storage/types.js";
import { invalidateTermCache } from "../../taxonomies/index.js";
import { canonicalJson } from "../../transfer/format/canonical.js";
import { sha256Hex } from "../../transfer/format/digest.js";
import { rowsPerInsert } from "../../transfer/format/limits.js";
import { insertRows } from "../../transfer/import/sql.js";
import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import { ErrorCode } from "../errors.js";
import { getSiteTitle } from "../site-title.js";
import type { ApiResult } from "../types.js";
import { runBackupToStorage } from "./backup.js";
import { readTableRows } from "./snapshot.js";

/** Largest backup file a restore accepts. */
export const BACKUP_RESTORE_MAX_BYTES = 32 * 1024 * 1024;

/** What the person restoring types when the site has no title. */
const FALLBACK_CONFIRMATION = "restore";

/** Entries listed per kind of change in a preview. */
const SAMPLE_LIMIT = 20;

const COLLECTION_SLUG = /^[a-z][a-z0-9_]*$/;

/** Joins the parts of a composite key; no stored value contains it. */
const KEY_SEPARATOR = "\x00";

type Row = Record<string, unknown>;

const backupFileSchema = z.object({
	format: z.literal("emdash-backup"),
	formatVersion: z.literal(1),
	emdashVersion: z.string().max(128),
	generatedAt: z.string().max(64),
	schema: z.record(
		z.string(),
		z.object({
			columns: z.array(z.string()),
			types: z.record(z.string(), z.string()).optional(),
		}),
	),
	tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});

export type BackupFile = z.infer<typeof backupFileSchema>;

export interface ParsedBackup {
	file: BackupFile;
	/** `sha256:` digest of the file's bytes. */
	digest: string;
}

export type RestoreBlockerCode =
	| "collection_missing"
	| "field_missing"
	| "newer_backup"
	| "slug_conflict"
	| "term_conflict"
	| "too_many_fields";

export interface RestoreBlocker {
	code: RestoreBlockerCode;
	collection?: string;
	/** Column names, a slug, a term, or a migration name, depending on the code. */
	detail?: string;
}

export interface RestoreEntrySample {
	id: string;
	slug: string | null;
	locale: string | null;
	title: string | null;
}

export interface RestoreCollectionChanges {
	collection: string;
	added: number;
	changed: number;
	removed: number;
	unchanged: number;
	samples: {
		added: RestoreEntrySample[];
		changed: RestoreEntrySample[];
		removed: RestoreEntrySample[];
	};
}

export interface RestorePreview {
	digest: string;
	generatedAt: string;
	emdashVersion: string;
	/** Text the restore request must repeat in `confirm`. */
	confirmation: string;
	collections: RestoreCollectionChanges[];
	/** Collections on the site that the backup doesn't contain; a restore leaves them alone. */
	untouchedCollections: string[];
	terms: { added: number; changed: number };
	totals: { added: number; changed: number; removed: number };
	blockers: RestoreBlocker[];
}

export interface RestoreResult {
	totals: RestorePreview["totals"];
	/** Archive name of the backup taken just before the restore. */
	safetyBackup: string;
}

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(code: string, message: string, details?: Record<string, unknown>): Failure {
	return { success: false, error: details ? { code, message, details } : { code, message } };
}

// ── Parsing ─────────────────────────────────────────────────────

export async function parseBackupFile(bytes: Uint8Array): Promise<ApiResult<ParsedBackup>> {
	if (bytes.byteLength > BACKUP_RESTORE_MAX_BYTES) {
		return fail(ErrorCode.BACKUP_TOO_LARGE, "The backup file is too large to restore");
	}
	let raw: unknown;
	try {
		raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		return fail(ErrorCode.BACKUP_INVALID, "The file is not an EmDash backup");
	}
	const parsed = backupFileSchema.safeParse(raw);
	if (!parsed.success) {
		return fail(ErrorCode.BACKUP_INVALID, "The file is not an EmDash backup");
	}
	return {
		success: true,
		data: { file: parsed.data, digest: `sha256:${await sha256Hex(bytes)}` },
	};
}

/** Read and parse an uploaded backup file, refusing it once it passes {@link BACKUP_RESTORE_MAX_BYTES}. */
export async function readBackupUpload(request: Request): Promise<ApiResult<ParsedBackup>> {
	const declared = Number(request.headers.get("Content-Length") ?? "0");
	if (declared > BACKUP_RESTORE_MAX_BYTES) {
		return fail(ErrorCode.BACKUP_TOO_LARGE, "The backup file is too large to restore");
	}
	if (!request.body) return fail(ErrorCode.BACKUP_INVALID, "The file is not an EmDash backup");

	const reader = request.body.getReader();
	const parts: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		// oxlint-disable-next-line no-await-in-loop -- the body arrives in order
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > BACKUP_RESTORE_MAX_BYTES) {
			await reader.cancel();
			return fail(ErrorCode.BACKUP_TOO_LARGE, "The backup file is too large to restore");
		}
		parts.push(value);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.byteLength;
	}
	return parseBackupFile(bytes);
}

// ── Row comparison ──────────────────────────────────────────────

/** A value's comparison form, so JSON text and the parsed value Postgres returns compare equal. */
function comparable(value: unknown): string {
	if (value === null || value === undefined) return "null";
	if (typeof value === "string") {
		const trimmed = value.trimStart();
		if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
			try {
				return canonicalJson(JSON.parse(value));
			} catch {
				// Not structured data.
			}
		}
		return JSON.stringify(value);
	}
	if (typeof value === "bigint") return value.toString();
	if (typeof value === "boolean") return value ? "1" : "0";
	if (typeof value === "object") {
		try {
			return canonicalJson(value);
		} catch {
			return JSON.stringify(value);
		}
	}
	return JSON.stringify(value) ?? "null";
}

function sameRow(a: Row, b: Row, columns: readonly string[]): boolean {
	return columns.every((column) => comparable(a[column]) === comparable(b[column]));
}

function keyPart(value: unknown): string {
	return typeof value === "string" ? value : comparable(value);
}

function keyOf(row: Row, keyColumns: readonly string[]): string {
	return keyColumns.map((column) => keyPart(row[column])).join(KEY_SEPARATOR);
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

/** Backup rows the site lacks or holds differently. */
function rowsToWrite(
	backupRows: readonly Row[],
	targetRows: readonly Row[],
	keyColumns: readonly string[],
	columns: readonly string[],
): { added: Row[]; changed: Row[]; unchanged: number } {
	const target = new Map(targetRows.map((row) => [keyOf(row, keyColumns), row]));
	const added: Row[] = [];
	const changed: Row[] = [];
	let unchanged = 0;
	for (const row of backupRows) {
		const existing = target.get(keyOf(row, keyColumns));
		if (!existing) added.push(row);
		else if (sameRow(row, existing, columns)) unchanged++;
		else changed.push(row);
	}
	return { added, changed, unchanged };
}

function sample(row: Row): RestoreEntrySample {
	return {
		id: String(row.id),
		slug: text(row.slug),
		locale: text(row.locale),
		title: text(row.title) ?? text(row.name),
	};
}

function firstDuplicate(rows: Iterable<Row>, key: (row: Row) => string | null): string | null {
	const seen = new Set<string>();
	for (const row of rows) {
		const value = key(row);
		if (value === null) continue;
		if (seen.has(value)) return value;
		seen.add(value);
	}
	return null;
}

// ── Planning ────────────────────────────────────────────────────

interface TablePlan {
	table: string;
	keyColumns: string[];
	columns: string[];
	rows: Row[];
}

interface CollectionPlan {
	slug: string;
	changes: RestoreCollectionChanges;
	entries: TablePlan;
	removedIds: string[];
	revisions: TablePlan;
	seo: TablePlan;
	assignments: { columns: string[]; rows: Row[]; entryGroups: string[] };
}

interface RestorePlan {
	preview: RestorePreview;
	collections: CollectionPlan[];
	terms: TablePlan;
}

function backupColumns(file: BackupFile, table: string): string[] {
	return file.schema[table]?.columns ?? [];
}

function rowsOf(file: BackupFile, table: string): Row[] {
	return file.tables[table] ?? [];
}

async function targetColumns(db: Kysely<Database>, table: string): Promise<string[]> {
	return (await listTableColumns(db, table)).map((column) => column.name);
}

/** Backup columns of `table` that the site's table also has. */
async function sharedColumns(
	db: Kysely<Database>,
	file: BackupFile,
	table: string,
): Promise<string[]> {
	const target = new Set(await targetColumns(db, table));
	return backupColumns(file, table).filter((column) => target.has(column));
}

/** Backup rows that differ from the site's rows of `collection`, read in pages. */
async function changedCollectionRows(
	db: Kysely<Database>,
	file: BackupFile,
	table: string,
	slug: string,
	keyColumns: string[],
): Promise<TablePlan> {
	const columns = await sharedColumns(db, file, table);
	const rows = rowsOf(file, table).filter((row) => row.collection === slug);
	const existing = rows.length
		? await readTableRows(db, table, columns, sql`collection = ${slug}`)
		: [];
	const diff = rowsToWrite(rows, existing, keyColumns, columns);
	return { table, keyColumns, columns, rows: [...diff.added, ...diff.changed] };
}

async function planCollection(
	db: Kysely<Database>,
	file: BackupFile,
	slug: string,
	blockers: RestoreBlocker[],
): Promise<CollectionPlan | null> {
	const table = `ec_${slug}`;
	const columns = backupColumns(file, table);
	const siteColumns = await targetColumns(db, table);
	const missing = columns.filter((column) => !siteColumns.includes(column));
	if (missing.length > 0) {
		blockers.push({ code: "field_missing", collection: slug, detail: missing.join(", ") });
		return null;
	}
	if (!columns.includes("id") || rowsPerInsert(columns.length) === 0) {
		blockers.push({ code: "too_many_fields", collection: slug });
		return null;
	}

	const rows = rowsOf(file, table);
	const siteRows = await readTableRows(db, table, siteColumns);
	const diff = rowsToWrite(rows, siteRows, ["id"], columns);
	const backupIds = new Set(rows.map((row) => String(row.id)));
	const kept = siteRows.filter((row) => !backupIds.has(String(row.id)));
	const removed = kept.filter((row) => row.deleted_at === null);

	const slugClash = firstDuplicate([...rows, ...kept], (row) =>
		text(row.slug) === null ? null : [String(row.slug), keyPart(row.locale)].join(KEY_SEPARATOR),
	);
	if (slugClash !== null) {
		blockers.push({
			code: "slug_conflict",
			collection: slug,
			detail: slugClash.split(KEY_SEPARATOR)[0],
		});
	}

	return {
		slug,
		changes: {
			collection: slug,
			added: diff.added.length,
			changed: diff.changed.length,
			removed: removed.length,
			unchanged: diff.unchanged,
			samples: {
				added: diff.added.slice(0, SAMPLE_LIMIT).map(sample),
				changed: diff.changed.slice(0, SAMPLE_LIMIT).map(sample),
				removed: removed.slice(0, SAMPLE_LIMIT).map(sample),
			},
		},
		entries: { table, keyColumns: ["id"], columns, rows: [...diff.added, ...diff.changed] },
		removedIds: removed.map((row) => String(row.id)),
		revisions: await changedCollectionRows(db, file, "revisions", slug, ["id"]),
		seo: await changedCollectionRows(db, file, "_emdash_seo", slug, ["collection", "content_id"]),
		assignments: {
			columns: await sharedColumns(db, file, "content_taxonomies"),
			rows: rowsOf(file, "content_taxonomies").filter((row) => row.collection === slug),
			entryGroups: [...new Set(rows.map((row) => text(row.translation_group) ?? String(row.id)))],
		},
	};
}

/** Terms ordered so each follows its parent when the parent is written too. */
function parentsFirst(rows: Row[]): Row[] {
	const byId = new Map(rows.map((row) => [String(row.id), row]));
	const ordered: Row[] = [];
	const placed = new Set<string>();
	const visiting = new Set<string>();
	const visit = (row: Row) => {
		const id = String(row.id);
		if (placed.has(id) || visiting.has(id)) return;
		visiting.add(id);
		const parentId = text(row.parent_id);
		const parent = parentId === null ? undefined : byId.get(parentId);
		if (parent) visit(parent);
		placed.add(id);
		ordered.push(row);
	};
	for (const row of rows) visit(row);
	return ordered;
}

async function planTerms(
	db: Kysely<Database>,
	file: BackupFile,
	blockers: RestoreBlocker[],
): Promise<{ plan: TablePlan; added: number; changed: number }> {
	const columns = await sharedColumns(db, file, "taxonomies");
	const rows = rowsOf(file, "taxonomies");
	const siteRows = rows.length ? await readTableRows(db, "taxonomies", columns) : [];
	const diff = rowsToWrite(rows, siteRows, ["id"], columns);

	const backupIds = new Set(rows.map((row) => String(row.id)));
	const finalRows = [...rows, ...siteRows.filter((row) => !backupIds.has(String(row.id)))];
	const clash =
		firstDuplicate(finalRows, (row) =>
			[String(row.name), String(row.slug), keyPart(row.locale)].join(KEY_SEPARATOR),
		) ??
		firstDuplicate(finalRows, (row) =>
			text(row.translation_group) === null
				? null
				: [String(row.translation_group), keyPart(row.locale).toLowerCase()].join(KEY_SEPARATOR),
		);
	if (clash !== null) {
		blockers.push({
			code: "term_conflict",
			detail: clash.split(KEY_SEPARATOR).slice(0, 2).join("/"),
		});
	}

	return {
		plan: {
			table: "taxonomies",
			keyColumns: ["id"],
			columns,
			rows: parentsFirst([...diff.added, ...diff.changed]),
		},
		added: diff.added.length,
		changed: diff.changed.length,
	};
}

async function planRestore(db: Kysely<Database>, parsed: ParsedBackup): Promise<RestorePlan> {
	const { file } = parsed;
	const blockers: RestoreBlocker[] = [];

	const siteMigrations = new Set(
		(await db.selectFrom("_emdash_migrations").select("name").execute()).map((row) => row.name),
	);
	const newer = rowsOf(file, "_emdash_migrations")
		.map((row) => text(row.name))
		.find((name) => name !== null && !siteMigrations.has(name));
	if (newer) blockers.push({ code: "newer_backup", detail: newer });

	const siteSlugs = new Set(
		(await db.selectFrom("_emdash_collections").select("slug").execute()).map((row) => row.slug),
	);
	const backupSlugs = [
		...new Set(
			rowsOf(file, "_emdash_collections")
				.map((row) => text(row.slug))
				.filter((slug): slug is string => slug !== null && COLLECTION_SLUG.test(slug)),
		),
	].toSorted();

	const collections: CollectionPlan[] = [];
	for (const slug of backupSlugs) {
		if (!siteSlugs.has(slug)) {
			blockers.push({ code: "collection_missing", collection: slug });
			continue;
		}
		// oxlint-disable-next-line no-await-in-loop -- one collection's rows in memory at a time
		const plan = await planCollection(db, file, slug, blockers);
		if (plan) collections.push(plan);
	}

	const terms = await planTerms(db, file, blockers);
	const totals = { added: 0, changed: 0, removed: 0 };
	for (const { changes } of collections) {
		totals.added += changes.added;
		totals.changed += changes.changed;
		totals.removed += changes.removed;
	}

	const title = await getSiteTitle(new OptionsRepository(db));
	return {
		collections,
		terms: terms.plan,
		preview: {
			digest: parsed.digest,
			generatedAt: file.generatedAt,
			emdashVersion: file.emdashVersion,
			confirmation: title?.trim() || FALLBACK_CONFIRMATION,
			collections: collections.map((plan) => plan.changes),
			untouchedCollections: [...siteSlugs].filter((slug) => !backupSlugs.includes(slug)).toSorted(),
			terms: { added: terms.added, changed: terms.changed },
			totals,
			blockers,
		},
	};
}

export async function previewBackupRestore(
	db: Kysely<Database>,
	parsed: ParsedBackup,
): Promise<ApiResult<RestorePreview>> {
	try {
		return { success: true, data: (await planRestore(db, parsed)).preview };
	} catch (error) {
		console.error("[backup] Failed to preview a restore:", error);
		return fail(ErrorCode.BACKUP_RESTORE_ERROR, "Failed to compare the backup with the site");
	}
}

// ── Applying ────────────────────────────────────────────────────

async function upsert(db: Kysely<Database>, plan: TablePlan): Promise<void> {
	if (plan.rows.length === 0 || plan.columns.length === 0) return;
	const update = plan.columns.filter((column) => !plan.keyColumns.includes(column));
	await insertRows(
		db,
		plan.table,
		plan.columns,
		plan.rows,
		update.length > 0 ? { type: "update", target: plan.keyColumns, update } : { type: "nothing" },
	);
}

async function applyCollection(
	db: Kysely<Database>,
	plan: CollectionPlan,
	now: string,
): Promise<void> {
	for (const ids of chunks(plan.removedIds, SQL_BATCH_SIZE)) {
		// oxlint-disable-next-line no-await-in-loop -- one statement per bind-parameter batch
		await sql`
			UPDATE ${sql.ref(plan.entries.table)}
			SET deleted_at = ${now}
			WHERE id IN (${sql.join(ids)}) AND deleted_at IS NULL
		`.execute(db);
	}
	await upsert(db, plan.revisions);
	await upsert(db, plan.entries);
	await upsert(db, plan.seo);

	const { assignments } = plan;
	if (assignments.columns.length === 0) return;
	for (const groups of chunks(assignments.entryGroups, SQL_BATCH_SIZE)) {
		// oxlint-disable-next-line no-await-in-loop -- one statement per bind-parameter batch
		await db
			.deleteFrom("content_taxonomies")
			.where("collection", "=", plan.slug)
			.where("entry_id", "in", groups)
			.execute();
	}
	if (assignments.rows.length > 0) {
		await insertRows(db, "content_taxonomies", assignments.columns, assignments.rows);
	}
}

export interface RestoreInput {
	/** The preview's `digest`. */
	digest: string;
	/** The preview's `confirmation`, as typed by the person restoring. */
	confirm: string;
	actorId: string;
	actorIp?: string;
	/** Archives to keep when the safety backup prunes old ones. */
	retention: number;
}

/**
 * Restore the backup into the site: check the digest and confirmation, take a
 * safety backup to storage, write the changes, and record the outcome in the
 * audit log.
 */
export async function restoreBackup(
	db: Kysely<Database>,
	storage: Storage,
	parsed: ParsedBackup,
	input: RestoreInput,
): Promise<ApiResult<RestoreResult>> {
	if (input.digest !== parsed.digest) {
		return fail(
			ErrorCode.BACKUP_DIGEST_MISMATCH,
			"The uploaded file is not the one that was previewed",
		);
	}

	let plan: RestorePlan;
	try {
		plan = await planRestore(db, parsed);
	} catch (error) {
		console.error("[backup] Failed to plan a restore:", error);
		return fail(ErrorCode.BACKUP_RESTORE_ERROR, "Failed to compare the backup with the site");
	}
	const { preview } = plan;
	if (input.confirm.trim() !== preview.confirmation) {
		return fail(ErrorCode.BACKUP_CONFIRMATION_MISMATCH, "The confirmation text does not match");
	}
	if (preview.blockers.length > 0) {
		return fail(ErrorCode.BACKUP_RESTORE_BLOCKED, "The backup can't be restored into this site", {
			blockers: preview.blockers,
		});
	}

	const safety = await runBackupToStorage(db, storage, input.retention);
	if (!safety.success) {
		return fail(ErrorCode.BACKUP_PRE_RESTORE_FAILED, "Could not back up the site before restoring");
	}

	const entry = {
		actorId: input.actorId,
		actorIp: input.actorIp,
		action: "backup_restore" as const,
		resourceType: "backup",
		resourceId: parsed.digest,
		details: {
			generatedAt: parsed.file.generatedAt,
			safetyBackup: safety.data.name,
			collections: plan.collections.map((collection) => collection.slug),
			...preview.totals,
			termsAdded: preview.terms.added,
			termsChanged: preview.terms.changed,
		},
	};

	try {
		const now = new Date().toISOString();
		await withTransaction(db, async (trx) => {
			await upsert(trx, plan.terms);
			for (const collection of plan.collections) {
				// oxlint-disable-next-line no-await-in-loop -- writes run in order inside one transaction
				await applyCollection(trx, collection, now);
			}
		});
	} catch (error) {
		console.error("[backup] Restore failed:", error);
		await recordRestore(db, { ...entry, status: "failure" });
		return fail(ErrorCode.BACKUP_RESTORE_ERROR, "The restore failed", {
			safetyBackup: safety.data.name,
		});
	}

	for (const collection of plan.collections) {
		invalidateCollectionCache(collection.slug);
		// oxlint-disable-next-line no-await-in-loop -- one bookkeeping write per collection
		await markContentMediaUsageCollectionStaleSafely(db, collection.slug, "CONTENT_USAGE_STALE");
	}
	invalidateTermCache();
	invalidateTaxonomyObjectCache();
	await recordRestore(db, { ...entry, status: "success" });

	return { success: true, data: { totals: preview.totals, safetyBackup: safety.data.name } };
}

/** A failed audit write is logged, not thrown, so it never reports a finished restore as failed. */
async function recordRestore(
	db: Kysely<Database>,
	entry: Parameters<AuditRepository["log"]>[0],
): Promise<void> {
	try {
		await new AuditRepository(db).log(entry);
	} catch (error) {
		console.error("[backup] Failed to write an audit log entry:", error);
	}
}
