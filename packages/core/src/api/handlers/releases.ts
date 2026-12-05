/**
 * Content releases: entries whose pending changes are previewed, published,
 * scheduled and reverted together.
 *
 * An entry's draft is its version in the release; an entry belongs to at most
 * one open or scheduled release. Publishing checks every entry first and
 * publishes none when one can't go live. The functions take a site's handlers
 * rather than a database so each publish goes through the site runtime's
 * policy hooks, review gate, co-editing room and after-hooks.
 */

import type { RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import {
	ACTIVE_RELEASE_STATUSES,
	ReleaseRepository,
	type Release,
	type ReleaseFailure,
	type ReleaseItem,
	type ReleaseProblem,
	type ReleaseStatus,
	type ReleaseType,
} from "../../database/repositories/releases.js";
import { RevisionRepository } from "../../database/repositories/revision.js";
import type { Database } from "../../database/types.js";
import type { ContentReleaseInfo } from "../../plugins/types.js";
import { loadReviewSettings } from "../../review/settings.js";
import { checkReviewGate, loadEntryReview, type ReviewStatus } from "../../review/state.js";
import { SchemaRegistry } from "../../schema/registry.js";
import { isMissingTableError } from "../../utils/db-errors.js";
import { ErrorCode } from "../errors.js";
import type { ApiResult } from "../types.js";
import { validateContentData } from "./validation.js";

export type { Release, ReleaseItem, ReleaseProblem, ReleaseStatus, ReleaseType };

/** A `publishing` claim older than this is taken to belong to a request that died. */
const STALE_PUBLISHING_MS = 15 * 60 * 1000;
/** Bounds the entries one release can hold, and so the work one publish does. */
export const MAX_RELEASE_ENTRIES = 200;
/** Scheduled releases published per sweep. */
const DUE_RELEASES_PER_SWEEP = 10;

interface LooseResult {
	success: boolean;
	data?: unknown;
	error?: { code: string; message: string; details?: Record<string, unknown> };
}

export interface ReleaseActor {
	id: string;
	role: RoleLevel;
}

/** The parts of a site's runtime a release uses: `locals.emdash`, or the runtime itself. */
export interface ReleaseSite {
	db: Kysely<Database>;
	handleContentGet(
		collection: string,
		id: string,
		locale?: string,
		referenceOptions?: { includeDrafts: boolean },
		draftOptions?: { includeStagedSlug?: boolean },
	): Promise<LooseResult>;
	handleContentPublish(
		collection: string,
		id: string,
		options?: {
			actor?: ReleaseActor;
			origin?: { source: "api" | "scheduler" };
			release?: ContentReleaseInfo;
			skipReviewGate?: boolean;
		},
	): Promise<LooseResult>;
	handleContentUnpublish(
		collection: string,
		id: string,
		options?: {
			actor?: ReleaseActor;
			origin?: { source: "api" | "scheduler" };
			release?: ContentReleaseInfo;
		},
	): Promise<LooseResult>;
	handleRevisionRestore(
		revisionId: string,
		callerUserId: string,
		role?: RoleLevel,
	): Promise<LooseResult>;
	checkPublishPolicy(
		collection: string,
		id: string,
		actor?: ReleaseActor,
	): Promise<{ code: string; message: string } | null>;
}

export interface ReleaseInput {
	name: string;
	description?: string | null;
	type: ReleaseType;
	scheduledAt?: string | null;
}

export interface ReleaseSummary extends Release {
	entryCount: number;
}

export type EntryChangeKind = "new" | "changed" | "unchanged" | "missing";

export interface ReleaseEntry {
	collection: string;
	entryId: string;
	title: string;
	locale: string | null;
	slug: string | null;
	status: string | null;
	change: { kind: EntryChangeKind; fields: string[] };
	editedBy: { id: string; name: string | null } | null;
	editedAt: string | null;
	addedBy: { id: string; name: string | null } | null;
	addedAt: string;
	review: { status: ReviewStatus; approvals: number; required: number } | null;
	problems: ReleaseProblem[];
	/** After publishing: whether the entry was published before the release. */
	previousStatus: string | null;
}

export interface ReleaseDetail extends ReleaseSummary {
	entries: ReleaseEntry[];
	createdByName: string | null;
	publishedByName: string | null;
}

export interface PublishedRelease {
	release: Release;
	published: Array<{ collection: string; id: string }>;
}

function fail<T>(code: string, message: string, details?: Record<string, unknown>): ApiResult<T> {
	return { success: false, error: { code, message, ...(details ? { details } : {}) } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

/** The entry a handler result carries, or null. */
function itemOf(result: LooseResult): Record<string, unknown> | null {
	if (!result.success || !isRecord(result.data)) return null;
	return isRecord(result.data.item) ? result.data.item : null;
}

function nowIso(now?: Date): string {
	return (now ?? new Date()).toISOString();
}

function isActive(release: Release): boolean {
	return ACTIVE_RELEASE_STATUSES.includes(release.status);
}

function isStalePublishing(release: Release, now: Date): boolean {
	return (
		release.status === "publishing" &&
		now.getTime() - Date.parse(release.updatedAt) > STALE_PUBLISHING_MS
	);
}

function normalizeInput(input: ReleaseInput): {
	name: string;
	description: string | null;
	type: ReleaseType;
	scheduledAt: string | null;
} {
	return {
		name: input.name.trim(),
		description: input.description?.trim() || null,
		type: input.type,
		scheduledAt: input.type === "scheduled" ? (input.scheduledAt ?? null) : null,
	};
}

function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
	if (isRecord(value)) {
		return `{${Object.keys(value)
			.toSorted()
			.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
			.join(",")}}`;
	}
	return JSON.stringify(value ?? null);
}

/** Which fields a publish would change, comparing the draft with the live version. */
export function describeChange(item: Record<string, unknown> | null): {
	kind: EntryChangeKind;
	fields: string[];
} {
	if (!item) return { kind: "missing", fields: [] };
	if (item.status !== "published") return { kind: "new", fields: [] };
	const data = isRecord(item.data) ? item.data : {};
	const live = isRecord(item.liveData) ? item.liveData : null;
	if (!str(item.draftRevisionId) || !live) return { kind: "unchanged", fields: [] };
	const keys = new Set([...Object.keys(data), ...Object.keys(live)]);
	const fields = [...keys]
		.filter((key) => !key.startsWith("_") && stableJson(data[key]) !== stableJson(live[key]))
		.toSorted();
	return { kind: fields.length > 0 ? "changed" : "unchanged", fields };
}

function hasPendingChanges(item: Record<string, unknown>): boolean {
	return item.status !== "published" || Boolean(str(item.draftRevisionId));
}

async function userNames(
	db: Kysely<Database>,
	ids: Array<string | null>,
): Promise<Map<string, string | null>> {
	const unique = [...new Set(ids.filter((id): id is string => !!id))];
	const names = new Map<string, string | null>();
	if (unique.length === 0) return names;
	const rows = await db
		.selectFrom("users")
		.select(["id", "name", "email"])
		.where("id", "in", unique)
		.execute();
	for (const row of rows) names.set(row.id, row.name?.trim() || row.email || null);
	return names;
}

function person(id: string | null, names: Map<string, string | null>) {
	return id ? { id, name: names.get(id) ?? null } : null;
}

async function titleFieldFor(
	db: Kysely<Database>,
	cache: Map<string, string | null>,
	collection: string,
): Promise<string | null> {
	if (cache.has(collection)) return cache.get(collection) ?? null;
	const info = await new SchemaRegistry(db).getCollection(collection);
	const field = info?.titleField ?? null;
	cache.set(collection, field);
	return field;
}

function titleOf(item: Record<string, unknown> | null, titleField: string | null, id: string) {
	if (!item) return id;
	const data = isRecord(item.data) ? item.data : {};
	for (const key of [titleField, "title", "name"]) {
		if (key && typeof data[key] === "string" && data[key].trim()) return data[key].trim();
	}
	return str(item.slug) ?? id;
}

async function loadEntry(
	site: ReleaseSite,
	collection: string,
	entryId: string,
): Promise<Record<string, unknown> | null> {
	const result = await site.handleContentGet(collection, entryId, undefined, undefined, {
		includeStagedSlug: true,
	});
	return itemOf(result);
}

/** Field validation of the version that would go live. */
async function validationProblems(
	db: Kysely<Database>,
	collection: string,
	entryId: string,
	item: Record<string, unknown>,
): Promise<ReleaseProblem[]> {
	const data = isRecord(item.data) ? item.data : {};
	const result = await validateContentData(db, collection, data);
	if (result.ok) return [];
	const issues = (result.error.details?.issues ?? []).filter(
		(issue) => issue.code !== "unknown_field",
	);
	if (result.error.details && issues.length === 0) return [];
	return [{ collection, entryId, code: result.error.code, message: result.error.message }];
}

interface Preflight {
	problems: ReleaseProblem[];
	/** Entries with pending changes, in the release's order. */
	toPublish: Array<{ item: ReleaseItem; entry: Record<string, unknown> }>;
}

/**
 * Everything that would stop an entry from going live, checked for every entry
 * before any is published.
 */
async function preflight(
	site: ReleaseSite,
	items: ReleaseItem[],
	actor: ReleaseActor | undefined,
): Promise<Preflight> {
	const problems: ReleaseProblem[] = [];
	const toPublish: Preflight["toPublish"] = [];
	for (const item of items) {
		const entry = await loadEntry(site, item.collection, item.entryId);
		if (!entry) {
			problems.push({
				collection: item.collection,
				entryId: item.entryId,
				code: ErrorCode.NOT_FOUND,
				message: "The entry no longer exists or is in the trash",
			});
			continue;
		}
		if (!hasPendingChanges(entry)) continue;
		problems.push(...(await validationProblems(site.db, item.collection, item.entryId, entry)));
		const review = await checkReviewGate(site.db, item.collection, item.entryId);
		if (review.refusal) {
			problems.push({
				collection: item.collection,
				entryId: item.entryId,
				code: review.refusal.code,
				message: review.refusal.message,
			});
		}
		const policy = await site.checkPublishPolicy(item.collection, item.entryId, actor);
		if (policy) {
			problems.push({
				collection: item.collection,
				entryId: item.entryId,
				code: policy.code,
				message: policy.message,
			});
		}
		toPublish.push({ item, entry });
	}
	return { problems, toPublish };
}

function invalid<T>(problems: ReleaseProblem[], action: string): ApiResult<T> {
	return fail(
		ErrorCode.RELEASE_INVALID,
		`${problems.length === 1 ? "One entry" : `${problems.length} entries`} can't be ${action}, so nothing was ${action}`,
		{ problems },
	);
}

// ── Reading ──

export async function handleReleaseList(
	db: Kysely<Database>,
	query: { status: "active" | "published" | "reverted" | "all"; limit: number; offset: number },
): Promise<ApiResult<{ items: ReleaseSummary[]; total: number; nextCursor?: string }>> {
	try {
		const { items, total } = await new ReleaseRepository(db).list(query);
		const next = query.offset + items.length;
		return {
			success: true,
			data: { items, total, ...(next < total ? { nextCursor: String(next) } : {}) },
		};
	} catch (error) {
		console.error("[releases] list failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to list releases");
	}
}

export async function handleReleaseGet(
	site: ReleaseSite,
	id: string,
): Promise<ApiResult<ReleaseDetail>> {
	try {
		const repo = new ReleaseRepository(site.db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		const items = await repo.listItems(id);
		const settings = await loadReviewSettings(site.db);
		const titleFields = new Map<string, string | null>();
		const revisions = new RevisionRepository(site.db);
		const loaded = [];
		for (const item of items) {
			const entry = await loadEntry(site, item.collection, item.entryId);
			const draftRevisionId = entry ? str(entry.draftRevisionId) : null;
			const draft = draftRevisionId ? await revisions.findById(draftRevisionId) : null;
			const editedBy = draft?.authorId ?? (entry ? str(entry.authorId) : null);
			const editedAt = draft?.createdAt ?? (entry ? str(entry.updatedAt) : null);
			const problems: ReleaseProblem[] = [];
			let review: ReleaseEntry["review"] = null;
			if (entry && isActive(release) && hasPendingChanges(entry)) {
				problems.push(...(await validationProblems(site.db, item.collection, item.entryId, entry)));
				if (settings.requiredApprovals > 0) {
					const state = await loadEntryReview(
						site.db,
						item.collection,
						// eslint-disable-next-line typescript/no-unsafe-type-assertion -- the handler returns a ContentItem
						entry as unknown as Parameters<typeof loadEntryReview>[2],
						settings,
					);
					review = {
						status: state.status,
						approvals: state.approvals.length,
						required: state.required,
					};
				}
			}
			if (!entry && isActive(release)) {
				problems.push({
					collection: item.collection,
					entryId: item.entryId,
					code: ErrorCode.NOT_FOUND,
					message: "The entry no longer exists or is in the trash",
				});
			}
			loaded.push({ item, entry, editedBy, editedAt, problems, review });
		}
		const names = await userNames(site.db, [
			release.createdBy,
			release.publishedBy,
			...loaded.flatMap(({ item, editedBy }) => [item.addedBy, editedBy]),
		]);
		const entries: ReleaseEntry[] = [];
		for (const { item, entry, editedBy, editedAt, problems, review } of loaded) {
			const titleField = await titleFieldFor(site.db, titleFields, item.collection);
			entries.push({
				collection: item.collection,
				entryId: item.entryId,
				title: titleOf(entry, titleField, item.entryId),
				locale: entry ? str(entry.locale) : null,
				slug: entry ? str(entry.slug) : null,
				status: entry ? str(entry.status) : null,
				change: isActive(release)
					? describeChange(entry)
					: { kind: entry ? "unchanged" : "missing", fields: [] },
				editedBy: person(editedBy, names),
				editedAt,
				addedBy: person(item.addedBy, names),
				addedAt: item.addedAt,
				review,
				problems,
				previousStatus: item.previousStatus,
			});
		}
		return {
			success: true,
			data: {
				...release,
				entryCount: items.length,
				entries,
				createdByName: release.createdBy ? (names.get(release.createdBy) ?? null) : null,
				publishedByName: release.publishedBy ? (names.get(release.publishedBy) ?? null) : null,
			},
		};
	} catch (error) {
		console.error("[releases] get failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to load the release");
	}
}

/** The open or scheduled release holding an entry's pending changes, if any. */
export async function handleEntryRelease(
	db: Kysely<Database>,
	collection: string,
	entryId: string,
): Promise<ApiResult<{ release: Release | null }>> {
	try {
		const release = await new ReleaseRepository(db).findActiveForEntry(collection, entryId);
		return { success: true, data: { release } };
	} catch (error) {
		console.error("[releases] entry lookup failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to look up the entry's release");
	}
}

// ── Editing ──

export async function handleReleaseCreate(
	db: Kysely<Database>,
	actor: ReleaseActor,
	input: ReleaseInput,
	now?: Date,
): Promise<ApiResult<Release>> {
	try {
		const values = normalizeInput(input);
		if (values.type === "scheduled" && !values.scheduledAt) {
			return fail(ErrorCode.VALIDATION_ERROR, "Choose when the release should publish");
		}
		const release = await new ReleaseRepository(db).create({
			...values,
			createdBy: actor.id,
			now: nowIso(now),
		});
		return { success: true, data: release };
	} catch (error) {
		console.error("[releases] create failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to create the release");
	}
}

export async function handleReleaseUpdate(
	db: Kysely<Database>,
	id: string,
	input: ReleaseInput,
	now?: Date,
): Promise<ApiResult<Release>> {
	try {
		const repo = new ReleaseRepository(db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status !== "open" && release.status !== "scheduled") {
			return fail(ErrorCode.RELEASE_STATE, "Only an open or scheduled release can be edited");
		}
		const values = normalizeInput(input);
		if (values.type === "scheduled" && !values.scheduledAt) {
			return fail(ErrorCode.VALIDATION_ERROR, "Choose when the release should publish");
		}
		const at = nowIso(now);
		await repo.update(id, { ...values, now: at });
		// A scheduled release stays scheduled only while it keeps a time.
		if (release.status === "scheduled" && values.type !== "scheduled") {
			await repo.transition(id, ["scheduled"], "open", at);
		}
		return { success: true, data: (await repo.findById(id))! };
	} catch (error) {
		console.error("[releases] update failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to update the release");
	}
}

export async function handleReleaseDelete(
	db: Kysely<Database>,
	id: string,
): Promise<ApiResult<{ deleted: true }>> {
	try {
		const repo = new ReleaseRepository(db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status === "published" || release.status === "publishing") {
			return fail(
				ErrorCode.RELEASE_STATE,
				"A published release can't be deleted; revert it first if it should be undone",
			);
		}
		await repo.delete(id);
		return { success: true, data: { deleted: true } };
	} catch (error) {
		console.error("[releases] delete failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to delete the release");
	}
}

export async function handleReleaseAddEntry(
	site: ReleaseSite,
	actor: ReleaseActor,
	id: string,
	entry: { collection: string; entryId: string },
	now?: Date,
): Promise<ApiResult<{ added: true }>> {
	try {
		const repo = new ReleaseRepository(site.db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status !== "open" && release.status !== "scheduled") {
			return fail(
				ErrorCode.RELEASE_STATE,
				"Entries can only be added to an open or scheduled release",
			);
		}
		const item = await loadEntry(site, entry.collection, entry.entryId);
		if (!item) return fail(ErrorCode.NOT_FOUND, "Entry not found");
		const entryId = str(item.id) ?? entry.entryId;
		const holding = await repo.findActiveForEntry(entry.collection, entryId);
		if (holding && holding.id !== id) {
			return fail(
				ErrorCode.ENTRY_IN_RELEASE,
				`This entry is already part of the release "${holding.name}"`,
				{ releaseId: holding.id, releaseName: holding.name },
			);
		}
		if (holding?.id === id) return { success: true, data: { added: true } };
		if (str(item.scheduledAt)) {
			return fail(
				ErrorCode.ENTRY_SCHEDULED,
				"This entry is scheduled to publish on its own. Unschedule it before adding it to a release.",
			);
		}
		if ((await repo.countItems(id)) >= MAX_RELEASE_ENTRIES) {
			return fail(
				ErrorCode.VALIDATION_ERROR,
				`A release can hold at most ${MAX_RELEASE_ENTRIES} entries`,
			);
		}
		await repo.addItem({
			releaseId: id,
			collection: entry.collection,
			entryId,
			addedBy: actor.id,
			now: nowIso(now),
		});
		return { success: true, data: { added: true } };
	} catch (error) {
		console.error("[releases] add entry failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to add the entry to the release");
	}
}

export async function handleReleaseRemoveEntry(
	db: Kysely<Database>,
	id: string,
	entry: { collection: string; entryId: string },
	now?: Date,
): Promise<ApiResult<{ removed: boolean }>> {
	try {
		const repo = new ReleaseRepository(db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status !== "open" && release.status !== "scheduled") {
			return fail(
				ErrorCode.RELEASE_STATE,
				"Entries can only be removed from an open or scheduled release",
			);
		}
		const removed = await repo.removeItem(id, entry.collection, entry.entryId, nowIso(now));
		return { success: true, data: { removed } };
	} catch (error) {
		console.error("[releases] remove entry failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to remove the entry from the release");
	}
}

// ── Scheduling ──

export async function handleReleaseSchedule(
	site: ReleaseSite,
	actor: ReleaseActor,
	id: string,
	scheduledAt: string,
	now?: Date,
): Promise<ApiResult<Release>> {
	try {
		const repo = new ReleaseRepository(site.db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status !== "open" && release.status !== "scheduled") {
			return fail(ErrorCode.RELEASE_STATE, "Only an open release can be scheduled");
		}
		const at = new Date(scheduledAt);
		if (Number.isNaN(at.getTime()) || at.getTime() <= (now ?? new Date()).getTime()) {
			return fail(ErrorCode.VALIDATION_ERROR, "Choose a time in the future");
		}
		const items = await repo.listItems(id);
		if (items.length === 0)
			return fail(ErrorCode.RELEASE_EMPTY, "Add entries to the release first");
		const { problems } = await preflight(site, items, actor);
		if (problems.length > 0) return invalid(problems, "scheduled");
		const moved = await repo.transition(id, ["open", "scheduled"], "scheduled", nowIso(now), {
			release_type: "scheduled",
			scheduled_at: at.toISOString(),
			last_error: null,
		});
		if (!moved)
			return fail(ErrorCode.RELEASE_STATE, "The release changed while it was being scheduled");
		return { success: true, data: (await repo.findById(id))! };
	} catch (error) {
		console.error("[releases] schedule failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to schedule the release");
	}
}

export async function handleReleaseUnschedule(
	db: Kysely<Database>,
	id: string,
	now?: Date,
): Promise<ApiResult<Release>> {
	try {
		const repo = new ReleaseRepository(db);
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status !== "scheduled") {
			return fail(ErrorCode.RELEASE_STATE, "The release isn't scheduled");
		}
		await repo.transition(id, ["scheduled"], "open", nowIso(now));
		return { success: true, data: (await repo.findById(id))! };
	} catch (error) {
		console.error("[releases] unschedule failed:", error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to unschedule the release");
	}
}

// ── Publishing and reverting ──

function releaseInfo(
	release: Release,
	action: ContentReleaseInfo["action"],
	last: boolean,
	entries: Array<{ collection: string; id: string }>,
): ContentReleaseInfo {
	return {
		id: release.id,
		name: release.name,
		action,
		last,
		...(last ? { entries } : {}),
	};
}

/**
 * Puts back entries a failed publish had already published, newest first, so
 * the release publishes all of its entries or none.
 */
async function undoPartialPublish(
	site: ReleaseSite,
	release: Release,
	done: Array<{ item: ReleaseItem; previousStatus: string; previousLiveRevisionId: string | null }>,
	actor: ReleaseActor | undefined,
): Promise<void> {
	for (const step of done.toReversed()) {
		const info = releaseInfo(release, "revert", false, []);
		try {
			if (step.previousStatus !== "published") {
				await site.handleContentUnpublish(step.item.collection, step.item.entryId, {
					actor,
					release: info,
				});
			} else if (step.previousLiveRevisionId && actor) {
				const restored = await site.handleRevisionRestore(
					step.previousLiveRevisionId,
					actor.id,
					actor.role,
				);
				if (restored.success) {
					await site.handleContentPublish(step.item.collection, step.item.entryId, {
						actor,
						release: info,
						skipReviewGate: true,
					});
				}
			}
		} catch (error) {
			console.error(
				`[releases] Failed to undo ${step.item.collection}/${step.item.entryId} after a failed publish:`,
				error,
			);
		}
	}
}

/**
 * Publishes every entry of a release, or none: each entry is checked first,
 * and a failure part of the way through puts back what was published.
 */
export async function publishRelease(
	site: ReleaseSite,
	id: string,
	options: { actor?: ReleaseActor; source: "api" | "scheduler"; now?: Date },
): Promise<ApiResult<PublishedRelease>> {
	const repo = new ReleaseRepository(site.db);
	const now = options.now ?? new Date();
	const release = await repo.findById(id);
	if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
	if (options.source === "scheduler" && release.status !== "scheduled") {
		return fail(ErrorCode.RELEASE_STATE, "The release is no longer scheduled");
	}
	const from: ReleaseStatus[] = isStalePublishing(release, now)
		? ["publishing"]
		: release.status === "open" || release.status === "scheduled"
			? [release.status]
			: [];
	if (from.length === 0) {
		return fail(
			ErrorCode.RELEASE_STATE,
			release.status === "publishing"
				? "The release is being published"
				: "The release was already published",
		);
	}
	const items = await repo.listItems(id);
	if (items.length === 0) return fail(ErrorCode.RELEASE_EMPTY, "Add entries to the release first");
	if (!(await repo.transition(id, from, "publishing", now.toISOString()))) {
		return fail(ErrorCode.RELEASE_STATE, "The release is being published");
	}
	const restoreStatus: ReleaseStatus =
		options.source === "scheduler" ? "open" : release.status === "scheduled" ? "scheduled" : "open";
	const giveUp = async (failure: Omit<ReleaseFailure, "at">) => {
		const at = new Date().toISOString();
		await repo.transition(id, ["publishing"], restoreStatus, at);
		await repo.recordFailure(id, { ...failure, at });
	};

	try {
		const { problems, toPublish } = await preflight(site, items, options.actor);
		if (problems.length > 0) {
			const result = invalid<PublishedRelease>(problems, "published");
			await giveUp({ message: result.success ? "" : result.error.message, problems });
			return result;
		}

		const entries = toPublish.map(({ item }) => ({
			collection: item.collection,
			id: item.entryId,
		}));
		const done: Array<{
			item: ReleaseItem;
			previousStatus: string;
			previousLiveRevisionId: string | null;
		}> = [];
		for (const [index, { item, entry }] of toPublish.entries()) {
			const previousStatus = str(entry.status) ?? "draft";
			const previousLiveRevisionId = str(entry.liveRevisionId);
			const result = await site.handleContentPublish(item.collection, item.entryId, {
				actor: options.actor,
				origin: { source: options.source },
				release: releaseInfo(release, "publish", index === toPublish.length - 1, entries),
			});
			if (!result.success) {
				await undoPartialPublish(site, release, done, options.actor);
				const problem: ReleaseProblem = {
					collection: item.collection,
					entryId: item.entryId,
					code: result.error?.code ?? ErrorCode.CONTENT_PUBLISH_ERROR,
					message: result.error?.message ?? "Failed to publish",
				};
				const failure = invalid<PublishedRelease>([problem], "published");
				await giveUp({
					message: failure.success ? "" : failure.error.message,
					problems: [problem],
				});
				return failure;
			}
			done.push({ item, previousStatus, previousLiveRevisionId });
			await repo.recordItemPublished(
				item,
				{ status: previousStatus, liveRevisionId: previousLiveRevisionId },
				str(itemOf(result)?.liveRevisionId),
			);
		}

		const at = new Date().toISOString();
		await repo.markPublished(id, options.actor?.id ?? null, at);
		return {
			success: true,
			data: { release: (await repo.findById(id))!, published: entries },
		};
	} catch (error) {
		console.error(`[releases] Publishing release ${id} failed:`, error);
		await giveUp({ message: "Publishing failed unexpectedly", problems: [] }).catch(() => {});
		return fail(ErrorCode.RELEASE_ERROR, "Failed to publish the release");
	}
}

/**
 * Puts each entry the release published back to what was live before: the
 * earlier published version, or unpublished for an entry the release published
 * for the first time.
 */
export async function revertRelease(
	site: ReleaseSite,
	id: string,
	actor: ReleaseActor,
	now?: Date,
): Promise<ApiResult<PublishedRelease>> {
	const repo = new ReleaseRepository(site.db);
	try {
		const release = await repo.findById(id);
		if (!release) return fail(ErrorCode.NOT_FOUND, "Release not found");
		if (release.status !== "published") {
			return fail(ErrorCode.RELEASE_STATE, "Only a published release can be reverted");
		}
		const items = (await repo.listItems(id)).filter((item) => item.previousStatus !== null);

		const problems: ReleaseProblem[] = [];
		for (const item of items) {
			if (item.previousStatus !== "published") continue;
			if (!item.previousLiveRevisionId) {
				problems.push({
					collection: item.collection,
					entryId: item.entryId,
					code: ErrorCode.NO_VERSION,
					message: "The version that was live before the release wasn't kept",
				});
				continue;
			}
			const entry = await loadEntry(site, item.collection, item.entryId);
			if (!entry) {
				problems.push({
					collection: item.collection,
					entryId: item.entryId,
					code: ErrorCode.NOT_FOUND,
					message: "The entry no longer exists or is in the trash",
				});
			} else if (str(entry.draftRevisionId)) {
				problems.push({
					collection: item.collection,
					entryId: item.entryId,
					code: ErrorCode.CONFLICT,
					message: "The entry has unpublished changes. Publish or discard them first.",
				});
			}
		}
		if (problems.length > 0) return invalid(problems, "reverted");

		const entries = items.map((item) => ({ collection: item.collection, id: item.entryId }));
		for (const [index, item] of items.entries()) {
			const info = releaseInfo(release, "revert", index === items.length - 1, entries);
			let result: LooseResult;
			if (item.previousStatus === "published" && item.previousLiveRevisionId) {
				result = await site.handleRevisionRestore(
					item.previousLiveRevisionId,
					actor.id,
					actor.role,
				);
				if (result.success) {
					result = await site.handleContentPublish(item.collection, item.entryId, {
						actor,
						origin: { source: "api" },
						release: info,
						skipReviewGate: true,
					});
				}
			} else {
				result = await site.handleContentUnpublish(item.collection, item.entryId, {
					actor,
					origin: { source: "api" },
					release: info,
				});
			}
			if (!result.success) {
				const problem: ReleaseProblem = {
					collection: item.collection,
					entryId: item.entryId,
					code: result.error?.code ?? ErrorCode.RELEASE_ERROR,
					message: result.error?.message ?? "Failed to revert",
				};
				await repo.recordFailure(id, {
					at: new Date().toISOString(),
					message: `Reverting stopped at an entry; ${index} of ${items.length} were reverted`,
					problems: [problem],
				});
				return fail(
					ErrorCode.RELEASE_ERROR,
					`Reverting stopped at an entry; ${index} of ${items.length} were reverted`,
					{ problems: [problem] },
				);
			}
		}
		await repo.markReverted(id, actor.id, nowIso(now));
		return { success: true, data: { release: (await repo.findById(id))!, published: entries } };
	} catch (error) {
		console.error(`[releases] Reverting release ${id} failed:`, error);
		return fail(ErrorCode.RELEASE_ERROR, "Failed to revert the release");
	}
}

/**
 * Publishes the scheduled releases whose time has come. Run by the scheduled
 * publishing sweep before it publishes individually scheduled entries.
 */
export async function publishDueReleases(
	site: ReleaseSite,
	now: Date,
): Promise<Array<{ collection: string; id: string }>> {
	let due: Release[];
	try {
		due = await new ReleaseRepository(site.db).listDue(now.toISOString(), DUE_RELEASES_PER_SWEEP);
	} catch (error) {
		if (!isMissingTableError(error))
			console.error("[releases] Failed to find due releases:", error);
		return [];
	}
	const published: Array<{ collection: string; id: string }> = [];
	for (const release of due) {
		const result = await publishRelease(site, release.id, { source: "scheduler", now });
		if (result.success) {
			published.push(...result.data.published);
		} else if (result.error.code !== ErrorCode.RELEASE_STATE) {
			console.error(`[releases] Scheduled release ${release.id} didn't publish:`, result.error);
		}
	}
	return published;
}

export async function findNextScheduledRelease(
	db: Kysely<Database>,
	after: Date,
	until: Date,
): Promise<Date | null> {
	try {
		const next = await new ReleaseRepository(db).findNextScheduledAt(
			after.toISOString(),
			until.toISOString(),
		);
		return next ? new Date(next) : null;
	} catch (error) {
		if (!isMissingTableError(error)) {
			console.error("[releases] Failed to find upcoming scheduled releases:", error);
		}
		return null;
	}
}
