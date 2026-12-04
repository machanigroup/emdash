import type { RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import { AuditRepository } from "../../database/repositories/audit.js";
import { ContentRepository } from "../../database/repositories/content.js";
import { EditorialThreadRepository } from "../../database/repositories/editorial-threads.js";
import { ReviewRepository } from "../../database/repositories/review.js";
import type { ContentItem } from "../../database/repositories/types.js";
import type { Database } from "../../database/types.js";
import { entryTitle } from "../../editorial/notifications.js";
import type { ReviewEvent } from "../../review/notifications.js";
import {
	loadReviewSettings,
	saveReviewSettings,
	type ReviewSettings,
} from "../../review/settings.js";
import {
	isEligibleReviewer,
	isOwnWork,
	loadEntryReview,
	type EntryReview,
	type ReviewStatus,
} from "../../review/state.js";
import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import { entryEditAccess } from "../authorize.js";
import { ErrorCode } from "../errors.js";
import { validateRev } from "../rev.js";
import type { ApiResult } from "../types.js";

export interface ReviewActor {
	id: string;
	role: RoleLevel;
}

export interface ReviewEntryRef {
	collection: string;
	id: string;
	locale?: string;
}

export interface ReviewPerson {
	id: string;
	name: string | null;
	avatarUrl: string | null;
}

export interface ReviewView {
	/** Approvals the site requires; 0 when reviews are off. */
	required: number;
	status: ReviewStatus;
	submittedBy: ReviewPerson | null;
	submittedAt: string | null;
	/** The editorial thread holding the latest "request changes" reason. */
	threadId: string | null;
	approvals: Array<{ approver: ReviewPerson | null; approvedAt: string }>;
	/** Approvals of an earlier draft that stopped counting when it was edited. */
	staleApprovals: number;
	can: { submit: boolean; approve: boolean; requestChanges: boolean };
	/** Why `can.approve` is false for a reviewer looking at an entry in review. */
	approveBlockedBy: "self_approval" | "already_approved" | "not_allowed" | null;
}

export interface ReviewQueueItem {
	collection: string;
	entryId: string;
	locale: string | null;
	title: string;
	submittedBy: ReviewPerson | null;
	submittedAt: string;
	approvals: number;
	required: number;
}

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(code: string, message: string): Failure {
	return { success: false, error: { code, message } };
}

function isFailure<T>(value: T | Failure): value is Failure {
	return typeof value === "object" && value !== null && "success" in value && !value.success;
}

const QUEUE_SCAN_LIMIT = 200;
const now = () => new Date().toISOString();

async function loadEntry(
	db: Kysely<Database>,
	ref: ReviewEntryRef,
): Promise<{ item: ContentItem } | Failure> {
	const collection = await db
		.selectFrom("_emdash_collections")
		.select("slug")
		.where("slug", "=", ref.collection)
		.executeTakeFirst();
	if (!collection) {
		return fail(ErrorCode.COLLECTION_NOT_FOUND, `Collection '${ref.collection}' not found`);
	}
	const item = await new ContentRepository(db).findByIdOrSlug(ref.collection, ref.id, ref.locale);
	if (!item) return fail(ErrorCode.NOT_FOUND, "Content not found");
	return { item };
}

async function findPeople(
	db: Kysely<Database>,
	ids: Iterable<string | null>,
): Promise<Map<string, ReviewPerson>> {
	const people = new Map<string, ReviewPerson>();
	const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
	for (const batch of chunks(wanted, SQL_BATCH_SIZE)) {
		// oxlint-disable-next-line no-await-in-loop -- batches keep each query under the bound-parameter limit
		const rows = await db
			.selectFrom("users")
			.select(["id", "name", "avatar_url"])
			.where("id", "in", batch)
			.execute();
		for (const row of rows) {
			people.set(row.id, { id: row.id, name: row.name, avatarUrl: row.avatar_url });
		}
	}
	return people;
}

function approveBlockedBy(
	settings: ReviewSettings,
	actor: ReviewActor,
	collection: string,
	item: ContentItem,
	review: EntryReview,
): ReviewView["approveBlockedBy"] {
	if (!isEligibleReviewer(settings, actor, collection)) return "not_allowed";
	if (!settings.allowSelfApproval && isOwnWork(item, review.request, actor.id)) {
		return "self_approval";
	}
	if (review.approvals.some((approval) => approval.approverId === actor.id)) {
		return "already_approved";
	}
	return null;
}

async function toView(
	db: Kysely<Database>,
	actor: ReviewActor,
	collection: string,
	item: ContentItem,
	settings: ReviewSettings,
	review: EntryReview,
): Promise<ReviewView> {
	const people = await findPeople(db, [
		review.request?.submittedBy ?? null,
		...review.approvals.map((approval) => approval.approverId),
	]);
	const enabled = settings.requiredApprovals > 0;
	const inReview = review.status === "in_review" || review.status === "approved";
	const blocked = inReview ? approveBlockedBy(settings, actor, collection, item, review) : null;
	return {
		required: settings.requiredApprovals,
		status: review.status,
		submittedBy: review.request?.submittedBy
			? (people.get(review.request.submittedBy) ?? null)
			: null,
		submittedAt: review.request?.submittedAt ?? null,
		threadId: review.request?.threadId ?? null,
		approvals: review.approvals.map((approval) => ({
			approver: people.get(approval.approverId) ?? null,
			approvedAt: approval.createdAt,
		})),
		staleApprovals: review.staleApprovals,
		can: {
			submit:
				enabled &&
				(review.status === "draft" || review.status === "changes_requested") &&
				entryEditAccess(actor, { authorId: item.authorId ?? "", status: item.status }) !== null,
			approve: enabled && review.status === "in_review" && blocked === null,
			requestChanges: enabled && inReview && isEligibleReviewer(settings, actor, collection),
		},
		approveBlockedBy: blocked,
	};
}

async function run<T>(label: string, fn: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
	try {
		return await fn();
	} catch (error) {
		console.error(`[review] ${label} failed:`, error);
		return fail(ErrorCode.REVIEW_ERROR, `Failed to ${label}`);
	}
}

interface ReviewContext {
	settings: ReviewSettings;
	item: ContentItem;
	review: EntryReview;
}

async function loadContext(
	db: Kysely<Database>,
	ref: ReviewEntryRef,
): Promise<ReviewContext | Failure> {
	const entry = await loadEntry(db, ref);
	if (isFailure(entry)) return entry;
	const settings = await loadReviewSettings(db);
	const review = await loadEntryReview(db, ref.collection, entry.item, settings);
	return { settings, item: entry.item, review };
}

async function respond(
	db: Kysely<Database>,
	actor: ReviewActor,
	ref: ReviewEntryRef,
): Promise<ApiResult<ReviewView>> {
	const context = await loadContext(db, ref);
	if (isFailure(context)) return context;
	return {
		success: true,
		data: await toView(db, actor, ref.collection, context.item, context.settings, context.review),
	};
}

function checkOpenForReview(context: ReviewContext): Failure | null {
	if (context.settings.requiredApprovals === 0) {
		return fail(ErrorCode.REVIEW_DISABLED, "Reviews are turned off for this site");
	}
	if (!context.review.revisionKey) {
		return fail(
			ErrorCode.REVIEW_NOTHING_PENDING,
			"This entry has no unpublished changes to review",
		);
	}
	return null;
}

export function handleReviewGet(
	db: Kysely<Database>,
	actor: ReviewActor,
	ref: ReviewEntryRef,
): Promise<ApiResult<ReviewView>> {
	return run("read the review", () => respond(db, actor, ref));
}

export interface ReviewActionResult<T> {
	result: ApiResult<T>;
	/** Set when the action succeeded and people should be told. */
	event?: ReviewEvent;
}

export async function handleReviewSubmit(
	db: Kysely<Database>,
	actor: ReviewActor,
	ref: ReviewEntryRef,
): Promise<ReviewActionResult<ReviewView>> {
	let event: ReviewEvent | undefined;
	const result = await run("submit for review", async () => {
		const context = await loadContext(db, ref);
		if (isFailure(context)) return context;
		const refused = checkOpenForReview(context);
		if (refused) return refused;
		const { item, review } = context;
		const access = entryEditAccess(actor, { authorId: item.authorId ?? "", status: item.status });
		if (!access) return fail(ErrorCode.FORBIDDEN, "You can't submit this entry for review");
		const unchanged =
			(review.status === "in_review" || review.status === "approved") &&
			review.request?.revisionKey === review.revisionKey;
		if (!unchanged) {
			await new ReviewRepository(db).submit({
				collection: ref.collection,
				entryId: item.id,
				revisionKey: review.revisionKey!,
				submittedBy: actor.id,
				now: now(),
			});
			await new AuditRepository(db).log({
				actorId: actor.id,
				action: "review_submit",
				resourceType: "content",
				resourceId: `${ref.collection}/${item.id}`,
				details: {
					collection: ref.collection,
					entryId: item.id,
					revisionKey: review.revisionKey,
					requiredApprovals: context.settings.requiredApprovals,
				},
				status: "success",
			});
			event = {
				kind: "review_requested",
				collection: ref.collection,
				entryId: item.id,
				actorId: actor.id,
			};
		}
		return respond(db, actor, ref);
	});
	return { result, event: result.success ? event : undefined };
}

export async function handleReviewApprove(
	db: Kysely<Database>,
	actor: ReviewActor,
	ref: ReviewEntryRef,
	input: { _rev?: string },
): Promise<ReviewActionResult<ReviewView>> {
	let event: ReviewEvent | undefined;
	const result = await run("approve the entry", async () => {
		const context = await loadContext(db, ref);
		if (isFailure(context)) return context;
		const refused = checkOpenForReview(context);
		if (refused) return refused;
		const { settings, item, review } = context;
		if (review.status !== "in_review" && review.status !== "approved") {
			return fail(ErrorCode.REVIEW_NOT_SUBMITTED, "This entry hasn't been submitted for review");
		}
		const revCheck = validateRev(input._rev, item);
		if (!revCheck.valid) return fail(ErrorCode.CONFLICT, revCheck.message);
		if (!isEligibleReviewer(settings, actor, ref.collection)) {
			return fail(ErrorCode.REVIEW_NOT_ALLOWED, "You aren't a reviewer for this collection");
		}
		if (!settings.allowSelfApproval && isOwnWork(item, review.request, actor.id)) {
			return fail(ErrorCode.REVIEW_SELF_APPROVAL, "You can't approve your own work on this site");
		}
		const added = await new ReviewRepository(db).approve({
			collection: ref.collection,
			entryId: item.id,
			revisionKey: review.revisionKey!,
			approverId: actor.id,
			now: now(),
		});
		if (added) {
			const approvals = review.approvals.length + 1;
			await new AuditRepository(db).log({
				actorId: actor.id,
				action: "review_approve",
				resourceType: "content",
				resourceId: `${ref.collection}/${item.id}`,
				details: {
					collection: ref.collection,
					entryId: item.id,
					revisionKey: review.revisionKey,
					approvals,
					requiredApprovals: settings.requiredApprovals,
				},
				status: "success",
			});
			event = {
				kind: "review_approved",
				collection: ref.collection,
				entryId: item.id,
				actorId: actor.id,
				approvals,
				required: settings.requiredApprovals,
			};
		}
		return respond(db, actor, ref);
	});
	return { result, event: result.success ? event : undefined };
}

export async function handleReviewRequestChanges(
	db: Kysely<Database>,
	actor: ReviewActor,
	ref: ReviewEntryRef,
	input: { reason: string; _rev?: string },
): Promise<ReviewActionResult<ReviewView>> {
	let event: ReviewEvent | undefined;
	const result = await run("request changes", async () => {
		const context = await loadContext(db, ref);
		if (isFailure(context)) return context;
		const refused = checkOpenForReview(context);
		if (refused) return refused;
		const { settings, item, review } = context;
		if (review.status !== "in_review" && review.status !== "approved") {
			return fail(ErrorCode.REVIEW_NOT_SUBMITTED, "This entry hasn't been submitted for review");
		}
		const revCheck = validateRev(input._rev, item);
		if (!revCheck.valid) return fail(ErrorCode.CONFLICT, revCheck.message);
		if (!isEligibleReviewer(settings, actor, ref.collection)) {
			return fail(ErrorCode.REVIEW_NOT_ALLOWED, "You aren't a reviewer for this collection");
		}
		const timestamp = now();
		const { threadId } = await new EditorialThreadRepository(db).createThread({
			collection: ref.collection,
			entryId: item.id,
			anchor: { type: "entry" },
			createdBy: actor.id,
			body: input.reason,
			now: timestamp,
		});
		await new ReviewRepository(db).requestChanges({
			collection: ref.collection,
			entryId: item.id,
			threadId,
			now: timestamp,
		});
		await new AuditRepository(db).log({
			actorId: actor.id,
			action: "review_request_changes",
			resourceType: "content",
			resourceId: `${ref.collection}/${item.id}`,
			details: {
				collection: ref.collection,
				entryId: item.id,
				revisionKey: review.revisionKey,
				threadId,
			},
			status: "success",
		});
		event = {
			kind: "review_changes_requested",
			collection: ref.collection,
			entryId: item.id,
			actorId: actor.id,
			threadId,
			reason: input.reason,
		};
		return respond(db, actor, ref);
	});
	return { result, event: result.success ? event : undefined };
}

/**
 * Entries in review on this site that `actor` may approve and hasn't yet,
 * oldest submission first.
 */
export function handleReviewQueue(
	db: Kysely<Database>,
	actor: ReviewActor,
	options: { limit: number },
): Promise<ApiResult<{ items: ReviewQueueItem[]; required: number }>> {
	return run("list entries to review", async () => {
		const settings = await loadReviewSettings(db);
		if (settings.requiredApprovals === 0) {
			return { success: true, data: { items: [], required: 0 } };
		}
		const requests = await new ReviewRepository(db).listInReview(QUEUE_SCAN_LIMIT);
		const content = new ContentRepository(db);
		const collections = new Set(
			(await db.selectFrom("_emdash_collections").select("slug").execute()).map((row) => row.slug),
		);
		const pending: Array<{ item: ContentItem; review: EntryReview; collection: string }> = [];
		for (const request of requests) {
			if (pending.length >= options.limit) break;
			if (!collections.has(request.collection)) continue;
			if (!isEligibleReviewer(settings, actor, request.collection)) continue;
			// oxlint-disable-next-line no-await-in-loop -- stops reading once the page is full
			const item = await content.findByIdOrSlug(request.collection, request.entryId);
			if (!item) continue;
			// oxlint-disable-next-line no-await-in-loop -- as above
			const review = await loadEntryReview(db, request.collection, item, settings);
			if (review.status !== "in_review") continue;
			if (!settings.allowSelfApproval && isOwnWork(item, review.request, actor.id)) continue;
			if (review.approvals.some((approval) => approval.approverId === actor.id)) continue;
			pending.push({ item, review, collection: request.collection });
		}
		const people = await findPeople(
			db,
			pending.map(({ review }) => review.request?.submittedBy ?? null),
		);
		const items: ReviewQueueItem[] = [];
		for (const { item, review, collection } of pending) {
			items.push({
				collection,
				entryId: item.id,
				locale: item.locale ?? null,
				// oxlint-disable-next-line no-await-in-loop -- bounded by the page size
				title: await entryTitle(db, collection, item.id),
				submittedBy: review.request?.submittedBy
					? (people.get(review.request.submittedBy) ?? null)
					: null,
				submittedAt: review.request?.submittedAt ?? "",
				approvals: review.approvals.length,
				required: settings.requiredApprovals,
			});
		}
		return { success: true, data: { items, required: settings.requiredApprovals } };
	});
}

export function handleReviewSettingsGet(
	db: Kysely<Database>,
): Promise<ApiResult<{ settings: ReviewSettings }>> {
	return run("read the review settings", async () => ({
		success: true,
		data: { settings: await loadReviewSettings(db) },
	}));
}

export function handleReviewSettingsUpdate(
	db: Kysely<Database>,
	actor: ReviewActor,
	settings: ReviewSettings,
): Promise<ApiResult<{ settings: ReviewSettings }>> {
	return run("save the review settings", async () => {
		const saved = await saveReviewSettings(db, settings);
		await new AuditRepository(db).log({
			actorId: actor.id,
			action: "settings_update",
			resourceType: "settings",
			resourceId: "review",
			details: { ...saved },
			status: "success",
		});
		return { success: true, data: { settings: saved } };
	});
}
