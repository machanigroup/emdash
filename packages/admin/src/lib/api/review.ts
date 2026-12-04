/**
 * Review cycle API: an entry's review status, submit, approve, request
 * changes, the "Needs my review" list and the site's review settings.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

export type ReviewStatus = "draft" | "in_review" | "changes_requested" | "approved" | "published";

export interface ReviewPerson {
	id: string;
	name: string | null;
	avatarUrl: string | null;
}

export interface EntryReview {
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

export interface ReviewQueue {
	items: ReviewQueueItem[];
	/** Approvals the site requires; 0 when reviews are off. */
	required: number;
}

export interface ReviewSettings {
	requiredApprovals: number;
	approverRoles: number[];
	collectionReviewers: Record<string, string[]>;
	allowSelfApproval: boolean;
}

export interface ReviewEntryRef {
	collection: string;
	id: string;
	locale?: string;
}

function reviewUrl(entry: ReviewEntryRef, action = ""): string {
	const base = `${API_BASE}/content/${encodeURIComponent(entry.collection)}/${encodeURIComponent(entry.id)}/review${action}`;
	return entry.locale ? `${base}?locale=${encodeURIComponent(entry.locale)}` : base;
}

function postJson(body: unknown): RequestInit {
	return {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	};
}

export function entryReviewQueryKey(entry: ReviewEntryRef) {
	return ["review", entry.collection, entry.id, entry.locale ?? null] as const;
}

export const REVIEW_QUEUE_QUERY_KEY = ["reviews", "mine"] as const;

export async function fetchEntryReview(entry: ReviewEntryRef): Promise<EntryReview> {
	const response = await apiFetch(reviewUrl(entry));
	return parseApiResponse<EntryReview>(response, i18n._(msg`Failed to load the review`));
}

export async function submitForReview(entry: ReviewEntryRef): Promise<EntryReview> {
	const response = await apiFetch(reviewUrl(entry, "/submit"), postJson({}));
	return parseApiResponse<EntryReview>(response, i18n._(msg`Failed to submit for review`));
}

export async function approveEntry(entry: ReviewEntryRef, rev?: string): Promise<EntryReview> {
	const response = await apiFetch(reviewUrl(entry, "/approve"), postJson({ _rev: rev }));
	return parseApiResponse<EntryReview>(response, i18n._(msg`Failed to approve`));
}

export async function requestChanges(
	entry: ReviewEntryRef,
	reason: string,
	rev?: string,
): Promise<EntryReview> {
	const response = await apiFetch(
		reviewUrl(entry, "/request-changes"),
		postJson({ reason, _rev: rev }),
	);
	return parseApiResponse<EntryReview>(response, i18n._(msg`Failed to request changes`));
}

export async function fetchReviewQueue(): Promise<ReviewQueue> {
	const response = await apiFetch(`${API_BASE}/reviews`);
	return parseApiResponse<ReviewQueue>(response, i18n._(msg`Failed to load entries to review`));
}

export async function fetchReviewSettings(): Promise<{ settings: ReviewSettings }> {
	const response = await apiFetch(`${API_BASE}/settings/review`);
	return parseApiResponse<{ settings: ReviewSettings }>(
		response,
		i18n._(msg`Failed to load review settings`),
	);
}

export async function updateReviewSettings(
	settings: ReviewSettings,
): Promise<{ settings: ReviewSettings }> {
	const response = await apiFetch(`${API_BASE}/settings/review`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(settings),
	});
	return parseApiResponse<{ settings: ReviewSettings }>(
		response,
		i18n._(msg`Failed to save review settings`),
	);
}
