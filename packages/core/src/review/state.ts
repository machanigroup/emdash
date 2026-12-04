import type { Kysely } from "kysely";

import { ErrorCode } from "../api/errors.js";
import { ContentRepository } from "../database/repositories/content.js";
import {
	ReviewRepository,
	type ReviewApproval,
	type ReviewRequest,
} from "../database/repositories/review.js";
import type { ContentItem } from "../database/repositories/types.js";
import type { Database } from "../database/types.js";
import { loadReviewSettings, type ReviewSettings } from "./settings.js";

export type ReviewStatus = "draft" | "in_review" | "changes_requested" | "approved" | "published";

export interface EntryReview {
	required: number;
	status: ReviewStatus;
	/** The draft approvals count toward, or null when the entry has nothing unpublished. */
	revisionKey: string | null;
	request: ReviewRequest | null;
	/** Approvals of the current draft. */
	approvals: ReviewApproval[];
	/** Approvals given to an earlier draft, which stopped counting when it was edited. */
	staleApprovals: number;
}

export interface ReviewActor {
	id: string;
	role: number;
}

function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value && typeof value === "object") {
		const entries = Object.entries(value)
			.filter(([, entry]) => entry !== undefined)
			.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
	}
	return JSON.stringify(value ?? null);
}

/** Whether the entry holds anything a publish would change. */
export function hasUnpublishedChanges(item: ContentItem): boolean {
	return item.status !== "published" || Boolean(item.draftRevisionId);
}

/**
 * Names the draft that would be published. Every saved edit of a collection
 * with revisions stages a new draft revision, so its ID changes with each edit;
 * other collections write to the entry itself, so its content is fingerprinted.
 */
export async function reviewRevisionKey(item: ContentItem): Promise<string | null> {
	if (!hasUnpublishedChanges(item)) return null;
	if (item.draftRevisionId) return `rev:${item.draftRevisionId}`;
	const payload = canonicalJson({ slug: item.slug ?? null, data: item.data ?? {} });
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
	const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
	return `sha256:${hex}`;
}

export async function loadEntryReview(
	db: Kysely<Database>,
	collection: string,
	item: ContentItem,
	settings: ReviewSettings,
): Promise<EntryReview> {
	const revisionKey = await reviewRevisionKey(item);
	const repo = new ReviewRepository(db);
	const [request, allApprovals] = await Promise.all([
		repo.findRequest(collection, item.id),
		repo.listApprovals(collection, item.id),
	]);
	const approvals = allApprovals.filter((approval) => approval.revisionKey === revisionKey);
	const required = settings.requiredApprovals;
	let status: ReviewStatus;
	if (!revisionKey) status = "published";
	else if (request?.state === "changes_requested") status = "changes_requested";
	else if (request?.state === "in_review") {
		status = approvals.length >= required ? "approved" : "in_review";
	} else status = "draft";
	return {
		required,
		status,
		revisionKey,
		request,
		approvals,
		staleApprovals: allApprovals.length - approvals.length,
	};
}

/** Whether the site's settings let `actor` approve entries of `collection`. */
export function isEligibleReviewer(
	settings: ReviewSettings,
	actor: ReviewActor,
	collection: string,
): boolean {
	const named = settings.collectionReviewers[collection];
	if (named && named.length > 0) return named.includes(actor.id);
	return settings.approverRoles.includes(actor.role);
}

/** The entry's author and whoever submitted it are the people whose own work it is. */
export function isOwnWork(
	item: Pick<ContentItem, "authorId">,
	request: Pick<ReviewRequest, "submittedBy"> | null,
	actorId: string,
): boolean {
	return item.authorId === actorId || request?.submittedBy === actorId;
}

export interface ReviewRefusal {
	code: typeof ErrorCode.REVIEW_REQUIRED;
	message: string;
	details: { required: number; approvals: number };
}

export interface ReviewGate {
	/** Approvals the site requires; 0 when reviews are off. */
	required: number;
	/** Who approved the draft about to be published. */
	approverIds: string[];
	refusal: ReviewRefusal | null;
}

/**
 * Refuses a publish or schedule while the entry's current draft has fewer
 * distinct approvals than the site requires.
 */
export async function checkReviewGate(
	db: Kysely<Database>,
	collection: string,
	id: string,
): Promise<ReviewGate> {
	const settings = await loadReviewSettings(db);
	const required = settings.requiredApprovals;
	if (required === 0) return { required, approverIds: [], refusal: null };
	const item = await new ContentRepository(db).findByIdOrSlug(collection, id);
	if (!item) return { required, approverIds: [], refusal: null };
	const review = await loadEntryReview(db, collection, item, settings);
	const approverIds = review.approvals.map((approval) => approval.approverId);
	if (review.status === "published" || review.status === "approved") {
		return { required, approverIds, refusal: null };
	}
	const approvals = review.status === "in_review" ? review.approvals.length : 0;
	return {
		required,
		approverIds,
		refusal: {
			code: ErrorCode.REVIEW_REQUIRED,
			message: `This entry needs ${required} approval${required === 1 ? "" : "s"} of its current draft before it can be published or scheduled; it has ${approvals}`,
			details: { required, approvals },
		},
	};
}
