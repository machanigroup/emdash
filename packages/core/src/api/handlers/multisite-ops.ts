/**
 * Operations views of a multi-site deployment for Deployment Admins: the
 * health of every site, and the audit history recorded on every site.
 */

import { hasPermission } from "@emdash-cms/auth";
import { sql, type Kysely } from "kysely";

import type { EmDashConfig } from "../../astro/integration/runtime.js";
import { MediaRepository } from "../../database/repositories/media.js";
import { OptionsRepository } from "../../database/repositories/options.js";
import { PluginStorageRepository } from "../../database/repositories/plugin-storage.js";
import {
	decodeCursor,
	encodeCursor,
	InvalidCursorError,
} from "../../database/repositories/types.js";
import type { Database } from "../../database/types.js";
import { validateIdentifier } from "../../database/validate.js";
import { listOrganizations, listOrgSites } from "../../multisite/repository.js";
import { SCHEDULED_POLICY_REJECTION_PREFIX } from "../../plugins/content-policy.js";
import { getSchedulerHealth, type SchedulerHealth } from "../../scheduler-health.js";
import type { Storage } from "../../storage/types.js";
import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import { toCsv } from "../../utils/csv.js";
import type { ApiResult } from "../types.js";
import { getBackupSettings, listBackupArchives } from "./backup.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";

export const AUDIT_PLUGIN_ID = "audit-log";
export const AUDIT_COLLECTION = "entries";
export const AUDIT_INDEXES = ["timestamp", "action", "resourceType", "collection"];
const WEBHOOK_PLUGIN_ID = "webhook-notifier";
const WEBHOOK_COLLECTION = "deliveries";
const WEBHOOK_INDEXES = ["timestamp", "webhookUrl", "status"];

/** Storage files compared against the media library, per site and check. */
export const UNREGISTERED_SCAN_LIMIT = 1000;
const STORAGE_PAGE_SIZE = 500;
/** Audit entries read from one site's log for one page of the combined history. */
const AUDIT_SCAN_LIMIT = 2000;
const AUDIT_READ_PAGE = 100;
export const AUDIT_PAGE_MAX = 500;

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(code: string, message: string, status?: number): Failure {
	return { success: false, error: { code, message }, ...(status ? { status } : {}) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireDeploymentAdmin(actor: MultiSiteActor): Failure | null {
	return hasPermission(actor, "sites:manage")
		? null
		: fail("FORBIDDEN", "Insufficient permissions");
}

interface DeploymentSite {
	id: string;
	name: string;
	status: "active" | "disabled";
	orgId: string;
	orgName: string;
}

async function deploymentSites(
	ctx: MultiSiteHandlerContext,
	actorId: string,
): Promise<DeploymentSite[]> {
	const orgs = await listOrganizations(ctx.controlPlane, actorId, { all: true });
	const perOrg = await Promise.all(
		orgs.map(async (org) =>
			(await listOrgSites(ctx.controlPlane, org.id)).map((site) => ({
				id: site.id,
				name: site.name,
				status: site.status,
				orgId: org.id,
				orgName: org.name,
			})),
		),
	);
	return perOrg.flat();
}

/** Opens a site's media storage from its config, or null when it has none. */
export function openSiteStorage(
	config: Pick<EmDashConfig, "storage">,
	createStorage: ((config: Record<string, unknown>) => Storage) | null | undefined,
): Storage | null {
	const options = config.storage?.config;
	if (!isRecord(options) || !createStorage) return null;
	return createStorage(options);
}

// ── Health ──────────────────────────────────────────────────────

export interface SiteHealth {
	siteId: string;
	siteName: string;
	orgId: string;
	orgName: string;
	status: "active" | "disabled";
	database: { reachable: boolean; latencyMs: number | null };
	/** The most recent publish on the site, or null when nothing is published. */
	lastPublish: { at: string; collection: string; id: string } | null;
	/** The webhook notifier's most recent delivery, or null when it has sent none. */
	lastWebhook: {
		at: string;
		event: string;
		status: "success" | "failed";
		httpStatus: number | null;
	} | null;
	backup: {
		/** When the newest stored backup archive was written, or null when there is none. */
		lastAt: string | null;
		scheduled: boolean;
	} | null;
	media: {
		count: number;
		/** Files in the site's storage that no media item points to. */
		unregisteredFiles: number | null;
		/** False when the site has more files than one check compares. */
		scanComplete: boolean;
	} | null;
	scheduled: {
		upcoming: number;
		/** Scheduled entries whose time has passed without being published. */
		overdue: number;
		/** Scheduled entries a content policy refused to publish. */
		rejected: number;
		scheduler: SchedulerHealth;
	} | null;
}

export interface SiteHealthDeps {
	/** Opens an active site's media storage, or null when it has none. */
	siteStorage: (siteId: string) => Promise<Storage | null>;
	now?: Date;
}

export async function lastPublish(db: Kysely<Database>): Promise<SiteHealth["lastPublish"]> {
	const collections = await db.selectFrom("_emdash_collections").select("slug").execute();
	const latest = await Promise.all(
		collections.map(async ({ slug }) => {
			validateIdentifier(slug);
			const row = await sql<{ id: string; published_at: string }>`
				SELECT id, published_at FROM ${sql.ref(`ec_${slug}`)}
				WHERE deleted_at IS NULL AND published_at IS NOT NULL
				ORDER BY published_at DESC
				LIMIT 1
			`.execute(db);
			const first = row.rows[0];
			return first ? { at: first.published_at, collection: slug, id: first.id } : null;
		}),
	);
	let newest: SiteHealth["lastPublish"] = null;
	for (const item of latest) {
		if (item && (!newest || item.at > newest.at)) newest = item;
	}
	return newest;
}

export async function lastWebhook(db: Kysely<Database>): Promise<SiteHealth["lastWebhook"]> {
	const deliveries = new PluginStorageRepository(
		db,
		WEBHOOK_PLUGIN_ID,
		WEBHOOK_COLLECTION,
		WEBHOOK_INDEXES,
	);
	const result = await deliveries.query({ orderBy: { timestamp: "desc" }, limit: 1 });
	const data = result.items[0]?.data;
	if (!isRecord(data) || typeof data.timestamp !== "string") return null;
	return {
		at: data.timestamp,
		event: typeof data.event === "string" ? data.event : "",
		status: data.status === "success" ? "success" : "failed",
		httpStatus: typeof data.httpStatus === "number" ? data.httpStatus : null,
	};
}

export async function scheduledHealth(
	db: Kysely<Database>,
	now: Date,
): Promise<NonNullable<SiteHealth["scheduled"]>> {
	const nowIso = now.toISOString();
	const collections = await db.selectFrom("_emdash_collections").select("slug").execute();
	const counts = await Promise.all(
		collections.map(async ({ slug }) => {
			validateIdentifier(slug);
			const result = await sql<{
				upcoming: number | string | null;
				overdue: number | string | null;
			}>`
				SELECT
					SUM(CASE WHEN scheduled_at > ${nowIso} THEN 1 ELSE 0 END) AS upcoming,
					SUM(CASE WHEN scheduled_at <= ${nowIso} THEN 1 ELSE 0 END) AS overdue
				FROM ${sql.ref(`ec_${slug}`)}
				WHERE deleted_at IS NULL AND scheduled_at IS NOT NULL
			`.execute(db);
			const row = result.rows[0];
			return { upcoming: Number(row?.upcoming ?? 0), overdue: Number(row?.overdue ?? 0) };
		}),
	);
	const [rejected, scheduler] = await Promise.all([
		new OptionsRepository(db).countByPrefix(SCHEDULED_POLICY_REJECTION_PREFIX),
		getSchedulerHealth(db, now),
	]);
	return {
		upcoming: counts.reduce((sum, count) => sum + count.upcoming, 0),
		overdue: counts.reduce((sum, count) => sum + count.overdue, 0),
		rejected,
		scheduler,
	};
}

/**
 * Media files are stored under flat keys; anything in a folder (backups,
 * transfer staging, plugin bundles) is not media.
 */
function isMediaFileKey(key: string): boolean {
	return !key.includes("/");
}

async function unregisteredFiles(
	db: Kysely<Database>,
	storage: Storage,
): Promise<{ unregisteredFiles: number; scanComplete: boolean }> {
	const keys: string[] = [];
	let cursor: string | undefined;
	let scanComplete = true;
	for (;;) {
		// oxlint-disable-next-line no-await-in-loop -- each page needs the previous cursor
		const page = await storage.list({ limit: STORAGE_PAGE_SIZE, cursor });
		for (const file of page.files) {
			if (isMediaFileKey(file.key)) keys.push(file.key);
		}
		cursor = page.nextCursor;
		if (!cursor) break;
		if (keys.length >= UNREGISTERED_SCAN_LIMIT) {
			scanComplete = false;
			break;
		}
	}
	const scanned = keys.slice(0, UNREGISTERED_SCAN_LIMIT);
	if (keys.length > UNREGISTERED_SCAN_LIMIT) scanComplete = false;
	const known = new Set<string>();
	for (const batch of chunks(scanned, SQL_BATCH_SIZE)) {
		const [media, attempts] = await Promise.all([
			db.selectFrom("media").select("storage_key").where("storage_key", "in", batch).execute(),
			db
				.selectFrom("_emdash_media_upload_attempts")
				.select("storage_key")
				.where("storage_key", "in", batch)
				.execute(),
		]);
		for (const row of [...media, ...attempts]) known.add(row.storage_key);
	}
	return {
		unregisteredFiles: scanned.filter((key) => !known.has(key)).length,
		scanComplete,
	};
}

async function settle<T>(label: string, siteId: string, work: () => Promise<T>): Promise<T | null> {
	try {
		return await work();
	} catch (error) {
		console.error(`[emdash:multisite] checking ${label} of site ${siteId} failed:`, error);
		return null;
	}
}

async function checkSite(
	ctx: MultiSiteHandlerContext,
	site: DeploymentSite,
	deps: SiteHealthDeps,
	now: Date,
): Promise<SiteHealth> {
	const health: SiteHealth = {
		siteId: site.id,
		siteName: site.name,
		orgId: site.orgId,
		orgName: site.orgName,
		status: site.status,
		database: { reachable: false, latencyMs: null },
		lastPublish: null,
		lastWebhook: null,
		backup: null,
		media: null,
		scheduled: null,
	};
	if (site.status !== "active") return health;

	const db = await settle("the database", site.id, () => ctx.siteDatabase(site.id));
	if (!db) return health;
	const started = Date.now();
	const reachable = await settle("the database", site.id, async () => {
		await sql`SELECT 1`.execute(db);
		return true;
	});
	if (!reachable) return health;
	health.database = { reachable: true, latencyMs: Date.now() - started };

	const storage = await settle("the storage", site.id, () => deps.siteStorage(site.id));
	const [publish, webhook, backup, media, scheduled] = await Promise.all([
		settle("the last publish", site.id, () => lastPublish(db)),
		settle("webhook deliveries", site.id, () => lastWebhook(db)),
		settle("backups", site.id, async () => {
			const settings = await getBackupSettings(db);
			const archives = storage ? await listBackupArchives(storage) : null;
			const newest = archives?.success ? archives.data[0] : undefined;
			return { lastAt: newest?.lastModified ?? null, scheduled: settings.enabled };
		}),
		settle("media", site.id, async () => {
			const count = await new MediaRepository(db).count();
			if (!storage) return { count, unregisteredFiles: null, scanComplete: false };
			return { count, ...(await unregisteredFiles(db, storage)) };
		}),
		settle("scheduled publishing", site.id, () => scheduledHealth(db, now)),
	]);
	health.lastPublish = publish;
	health.lastWebhook = webhook;
	health.backup = backup;
	health.media = media;
	health.scheduled = scheduled;
	return health;
}

/** The health of every site in the deployment. Deployment Admins only. */
export async function handleSiteHealth(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	deps: SiteHealthDeps,
): Promise<ApiResult<{ items: SiteHealth[]; checkedAt: string }>> {
	const denied = requireDeploymentAdmin(actor);
	if (denied) return denied;
	try {
		const now = deps.now ?? new Date();
		const sites = await deploymentSites(ctx, actor.id);
		const items = await Promise.all(sites.map((site) => checkSite(ctx, site, deps, now)));
		return { success: true, data: { items, checkedAt: now.toISOString() } };
	} catch (error) {
		console.error("[emdash:multisite] checking site health failed:", error);
		return fail("MULTISITE_ERROR", "Failed to check site health", 500);
	}
}

// ── Audit history ───────────────────────────────────────────────

export interface CrossSiteAuditEntry {
	/** Unique across the deployment: the site id and the entry's id. */
	key: string;
	siteId: string;
	siteName: string;
	orgId: string;
	orgName: string;
	timestamp: string;
	action: string;
	resourceType: string;
	resourceId: string;
	collection: string | null;
	title: string | null;
	/** For a restored version, when that version was saved. */
	restoredFrom?: string | null;
	/** The version a publish, restore or rollback concerns, when the entry recorded it. */
	revisionId?: string | null;
	/** For a rollback, the version it replaced. */
	replacedRevisionId?: string | null;
	/**
	 * Whether the site still keeps the version rolling back from this entry restores: a
	 * rollback's replaced version, otherwise `revisionId`. Null when there is none.
	 */
	versionAvailable?: boolean | null;
	userId: string | null;
	/** The account's name or email, or null for system changes and removed accounts. */
	userName: string | null;
}

export interface CrossSiteAuditQuery {
	orgId?: string;
	siteId?: string;
	userId?: string;
	collection?: string;
	action?: string;
	/** Inclusive ISO lower bound. */
	from?: string;
	/** Exclusive ISO upper bound. */
	to?: string;
	cursor?: string;
	limit: number;
}

interface AuditPosition {
	timestamp: string;
	siteId: string;
	id: string;
}

/** Newest first; ties ordered by site, then by entry id, newest first. */
function compareAudit(a: AuditPosition, b: AuditPosition): number {
	if (a.timestamp !== b.timestamp) return a.timestamp > b.timestamp ? -1 : 1;
	if (a.siteId !== b.siteId) return a.siteId < b.siteId ? -1 : 1;
	if (a.id !== b.id) return a.id > b.id ? -1 : 1;
	return 0;
}

function encodeAuditCursor(position: AuditPosition): string {
	return encodeCursor(position.timestamp, JSON.stringify([position.siteId, position.id]));
}

function decodeAuditCursor(cursor: string): AuditPosition {
	const { orderValue, id } = decodeCursor(cursor);
	let parsed: unknown;
	try {
		parsed = JSON.parse(id);
	} catch {
		throw new InvalidCursorError(cursor);
	}
	if (
		!Array.isArray(parsed) ||
		parsed.length !== 2 ||
		typeof parsed[0] !== "string" ||
		typeof parsed[1] !== "string"
	) {
		throw new InvalidCursorError(cursor);
	}
	return { timestamp: orderValue, siteId: parsed[0], id: parsed[1] };
}

interface RawAuditEntry extends AuditPosition {
	data: Record<string, unknown>;
}

interface SiteAuditRead {
	items: RawAuditEntry[];
	/** The last entry read when the read stopped before the end of the site's log. */
	frontier: AuditPosition | null;
}

async function readSiteAudit(
	db: Kysely<Database>,
	siteId: string,
	query: CrossSiteAuditQuery,
	after: AuditPosition | null,
	want: number,
): Promise<SiteAuditRead> {
	const entries = new PluginStorageRepository(db, AUDIT_PLUGIN_ID, AUDIT_COLLECTION, AUDIT_INDEXES);
	const timestamp: { gte?: string; lt?: string; lte?: string } = {};
	if (query.from) timestamp.gte = query.from;
	if (after && (!query.to || after.timestamp < query.to)) timestamp.lte = after.timestamp;
	else if (query.to) timestamp.lt = query.to;
	const where = {
		...(query.collection ? { collection: query.collection } : {}),
		...(query.action ? { action: query.action } : {}),
		...(Object.keys(timestamp).length > 0 ? { timestamp } : {}),
	};
	const items: RawAuditEntry[] = [];
	let cursor: string | undefined;
	let read = 0;
	for (;;) {
		// oxlint-disable-next-line no-await-in-loop -- each page needs the previous cursor
		const page = await entries.query({
			where,
			orderBy: { timestamp: "desc" },
			limit: AUDIT_READ_PAGE,
			cursor,
		});
		let last: AuditPosition | null = null;
		for (const item of page.items) {
			read++;
			const data = item.data;
			if (!isRecord(data) || typeof data.timestamp !== "string") continue;
			const position = { timestamp: data.timestamp, siteId, id: item.id };
			last = position;
			if (after && compareAudit(position, after) <= 0) continue;
			if (query.userId && data.userId !== query.userId) continue;
			items.push({ ...position, data });
		}
		cursor = page.hasMore ? page.cursor : undefined;
		if (!cursor) return { items, frontier: null };
		if (items.length >= want || read >= AUDIT_SCAN_LIMIT) return { items, frontier: last };
	}
}

function str(value: unknown): string | null {
	return typeof value === "string" && value !== "" ? value : null;
}

function auditRevisionId(item: RawAuditEntry, key = "revisionId"): string | null {
	const metadata = isRecord(item.data.metadata) ? item.data.metadata : {};
	return item.data.resourceType === "content" ? str(metadata[key]) : null;
}

/** The version a Roll back action on this entry restores. */
function rollbackRevisionId(item: RawAuditEntry): string | null {
	return auditRevisionId(
		item,
		item.data.action === "rollback" ? "replacedRevisionId" : "revisionId",
	);
}

/** Which versions the page's Roll back actions restore each site still keeps, one query per site. */
async function keptVersions(
	sites: ReadonlyArray<{ siteId: string; db: Kysely<Database> | null }>,
	page: readonly RawAuditEntry[],
): Promise<Set<string>> {
	const kept = new Set<string>();
	await Promise.all(
		sites.map(async ({ siteId, db }) => {
			if (!db) return;
			const ids = [
				...new Set(
					page
						.filter((item) => item.siteId === siteId)
						.map(rollbackRevisionId)
						.filter((id) => id !== null),
				),
			];
			for (const batch of chunks(ids, SQL_BATCH_SIZE)) {
				// oxlint-disable-next-line no-await-in-loop -- batches of one site's ids
				const rows = await db
					.selectFrom("revisions")
					.select("id")
					.where("id", "in", batch)
					.execute();
				for (const row of rows) kept.add(`${siteId}:${row.id}`);
			}
		}),
	);
	return kept;
}

function versionFields(
	item: RawAuditEntry,
	metadata: Record<string, unknown>,
	kept: ReadonlySet<string>,
): Pick<CrossSiteAuditEntry, "revisionId" | "replacedRevisionId" | "versionAvailable"> {
	const target = rollbackRevisionId(item);
	return {
		revisionId: auditRevisionId(item),
		replacedRevisionId: str(metadata.replacedRevisionId),
		versionAvailable: target ? kept.has(`${item.siteId}:${target}`) : null,
	};
}

/**
 * One page of the audit history recorded by each site's audit-log plugin,
 * merged across sites and newest first. Deployment Admins only.
 */
export async function handleCrossSiteAudit(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	query: CrossSiteAuditQuery,
): Promise<ApiResult<{ items: CrossSiteAuditEntry[]; nextCursor?: string }>> {
	const denied = requireDeploymentAdmin(actor);
	if (denied) return denied;
	try {
		const after = query.cursor ? decodeAuditCursor(query.cursor) : null;
		const sites = (await deploymentSites(ctx, actor.id)).filter(
			(site) =>
				site.status === "active" &&
				(!query.orgId || site.orgId === query.orgId) &&
				(!query.siteId || site.id === query.siteId),
		);
		const limit = Math.min(Math.max(1, query.limit), AUDIT_PAGE_MAX);
		const reads = await Promise.all(
			sites.map(async (site) => {
				const db = await ctx.siteDatabase(site.id);
				if (!db) {
					return { site, db, read: { items: [], frontier: null } satisfies SiteAuditRead };
				}
				return { site, db, read: await readSiteAudit(db, site.id, query, after, limit + 1) };
			}),
		);

		let cutoff: AuditPosition | null = null;
		for (const { read } of reads) {
			if (read.frontier && (!cutoff || compareAudit(read.frontier, cutoff) < 0)) {
				cutoff = read.frontier;
			}
		}
		const siteById = new Map(sites.map((site) => [site.id, site]));
		const merged = reads
			.flatMap(({ read }) => read.items)
			.filter((item) => !cutoff || compareAudit(item, cutoff) <= 0)
			.toSorted(compareAudit);
		const page = merged.slice(0, limit);
		let next: AuditPosition | null = null;
		if (merged.length > limit) next = page.at(-1) ?? null;
		else if (cutoff) next = cutoff;

		const userIds = [
			...new Set(page.map((item) => str(item.data.userId)).filter((id) => id !== null)),
		];
		const names = new Map<string, string>();
		for (const batch of chunks(userIds, SQL_BATCH_SIZE)) {
			const accounts = await ctx.accounts
				.selectFrom("users")
				.select(["id", "name", "email"])
				.where("id", "in", batch)
				.execute();
			for (const account of accounts) names.set(account.id, account.name || account.email);
		}

		const kept = await keptVersions(
			reads.map(({ site, db }) => ({ siteId: site.id, db })),
			page,
		);

		const items = page.map((item): CrossSiteAuditEntry => {
			const site = siteById.get(item.siteId)!;
			const userId = str(item.data.userId);
			const metadata = isRecord(item.data.metadata) ? item.data.metadata : {};
			return {
				key: `${item.siteId}:${item.id}`,
				siteId: item.siteId,
				siteName: site.name,
				orgId: site.orgId,
				orgName: site.orgName,
				timestamp: item.timestamp,
				action: str(item.data.action) ?? "",
				resourceType: str(item.data.resourceType) ?? "",
				resourceId: str(item.data.resourceId) ?? "",
				collection: str(item.data.collection),
				title: str(metadata.title),
				restoredFrom: str(metadata.revisionCreatedAt),
				...versionFields(item, metadata, kept),
				userId,
				userName: userId ? (names.get(userId) ?? null) : null,
			};
		});
		return {
			success: true,
			data: next ? { items, nextCursor: encodeAuditCursor(next) } : { items },
		};
	} catch (error) {
		if (error instanceof InvalidCursorError) {
			return fail("INVALID_CURSOR", "Invalid cursor", 400);
		}
		console.error("[emdash:multisite] reading audit history failed:", error);
		return fail("MULTISITE_ERROR", "Failed to load audit history", 500);
	}
}

const AUDIT_CSV_HEADER = [
	"timestamp",
	"organization",
	"site",
	"user",
	"user_id",
	"action",
	"collection",
	"entry",
	"resource_type",
	"resource_id",
] as const;

/** Audit entries as a CSV document. */
export function auditCsv(entries: readonly CrossSiteAuditEntry[]): string {
	return toCsv(AUDIT_CSV_HEADER, entries.map(auditCsvRow));
}

function auditCsvRow(entry: CrossSiteAuditEntry): Array<string | null> {
	return [
		entry.timestamp,
		entry.orgName,
		entry.siteName,
		entry.userName,
		entry.userId,
		entry.action,
		entry.collection,
		entry.title,
		entry.resourceType,
		entry.resourceId,
	];
}
