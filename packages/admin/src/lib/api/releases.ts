/**
 * Content releases API: entries whose pending changes are previewed,
 * published, scheduled and reverted together.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";
import type { ReviewStatus } from "./review.js";

export type ReleaseType = "asap" | "scheduled" | "undecided";
export type ReleaseStatus = "open" | "scheduled" | "publishing" | "published" | "reverted";
export type ReleaseListStatus = "active" | "published" | "reverted" | "all";

export interface ReleaseProblem {
	collection: string;
	entryId: string;
	code: string;
	message: string;
}

export interface Release {
	id: string;
	name: string;
	description: string | null;
	type: ReleaseType;
	scheduledAt: string | null;
	status: ReleaseStatus;
	lastError: { at: string; message: string; problems: ReleaseProblem[] } | null;
	createdBy: string | null;
	createdAt: string;
	updatedAt: string;
	publishedAt: string | null;
	publishedBy: string | null;
	revertedAt: string | null;
	revertedBy: string | null;
}

export interface ReleaseSummary extends Release {
	entryCount: number;
}

export interface ReleasePerson {
	id: string;
	name: string | null;
}

export interface ReleaseEntry {
	collection: string;
	entryId: string;
	title: string;
	locale: string | null;
	slug: string | null;
	status: string | null;
	change: { kind: "new" | "changed" | "unchanged" | "missing"; fields: string[] };
	editedBy: ReleasePerson | null;
	editedAt: string | null;
	addedBy: ReleasePerson | null;
	addedAt: string;
	review: { status: ReviewStatus; approvals: number; required: number } | null;
	problems: ReleaseProblem[];
	previousStatus: string | null;
}

export interface ReleaseDetail extends ReleaseSummary {
	entries: ReleaseEntry[];
	createdByName: string | null;
	publishedByName: string | null;
}

export interface ReleaseInput {
	name: string;
	description: string | null;
	type: ReleaseType;
	scheduledAt: string | null;
}

export const RELEASES_QUERY_KEY = ["releases"] as const;

export function releaseQueryKey(id: string) {
	return ["releases", "detail", id] as const;
}

export function entryReleaseQueryKey(collection: string, id: string) {
	return ["releases", "entry", collection, id] as const;
}

function json(method: string, body?: unknown): RequestInit {
	return {
		method,
		headers: { "Content-Type": "application/json" },
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	};
}

function releaseUrl(id: string, action = ""): string {
	return `${API_BASE}/releases/${encodeURIComponent(id)}${action}`;
}

export async function fetchReleases(params: {
	status: ReleaseListStatus;
	limit: number;
	offset: number;
}): Promise<{ items: ReleaseSummary[]; total: number }> {
	const search = new URLSearchParams({ status: params.status, limit: String(params.limit) });
	if (params.offset > 0) search.set("cursor", String(params.offset));
	const response = await apiFetch(`${API_BASE}/releases?${search.toString()}`);
	return parseApiResponse(response, i18n._(msg`Failed to load releases`));
}

export async function fetchRelease(id: string): Promise<ReleaseDetail> {
	const response = await apiFetch(releaseUrl(id));
	return parseApiResponse(response, i18n._(msg`Failed to load the release`));
}

export async function createRelease(input: ReleaseInput): Promise<Release> {
	const response = await apiFetch(`${API_BASE}/releases`, json("POST", input));
	return parseApiResponse(response, i18n._(msg`Failed to create the release`));
}

export async function updateRelease(id: string, input: ReleaseInput): Promise<Release> {
	const response = await apiFetch(releaseUrl(id), json("PUT", input));
	return parseApiResponse(response, i18n._(msg`Failed to save the release`));
}

export async function deleteRelease(id: string): Promise<void> {
	const response = await apiFetch(releaseUrl(id), json("DELETE"));
	await parseApiResponse(response, i18n._(msg`Failed to delete the release`));
}

export async function addReleaseEntry(
	id: string,
	entry: { collection: string; entryId: string },
): Promise<void> {
	const response = await apiFetch(releaseUrl(id, "/entries"), json("POST", entry));
	await parseApiResponse(response, i18n._(msg`Failed to add the entry to the release`));
}

export async function removeReleaseEntry(
	id: string,
	entry: { collection: string; entryId: string },
): Promise<void> {
	const search = new URLSearchParams({ collection: entry.collection, entryId: entry.entryId });
	const response = await apiFetch(
		`${releaseUrl(id, "/entries")}?${search.toString()}`,
		json("DELETE"),
	);
	await parseApiResponse(response, i18n._(msg`Failed to remove the entry from the release`));
}

export async function publishRelease(id: string): Promise<{ release: Release }> {
	const response = await apiFetch(releaseUrl(id, "/publish"), json("POST", {}));
	return parseApiResponse(response, i18n._(msg`Failed to publish the release`));
}

export async function scheduleRelease(id: string, scheduledAt: string): Promise<Release> {
	const response = await apiFetch(releaseUrl(id, "/schedule"), json("POST", { scheduledAt }));
	return parseApiResponse(response, i18n._(msg`Failed to schedule the release`));
}

export async function unscheduleRelease(id: string): Promise<Release> {
	const response = await apiFetch(releaseUrl(id, "/schedule"), json("DELETE"));
	return parseApiResponse(response, i18n._(msg`Failed to unschedule the release`));
}

export async function revertRelease(id: string): Promise<{ release: Release }> {
	const response = await apiFetch(releaseUrl(id, "/revert"), json("POST", {}));
	return parseApiResponse(response, i18n._(msg`Failed to revert the release`));
}

export async function fetchReleasePreviewUrl(
	id: string,
): Promise<{ url: string; expiresAt: number }> {
	const response = await apiFetch(
		releaseUrl(id, "/preview-url"),
		json("POST", { expiresIn: "1d" }),
	);
	return parseApiResponse(response, i18n._(msg`Failed to create the preview link`));
}

export async function fetchEntryRelease(
	collection: string,
	id: string,
): Promise<{ release: Release | null }> {
	const response = await apiFetch(
		`${API_BASE}/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}/release`,
	);
	return parseApiResponse(response, i18n._(msg`Failed to load the entry's release`));
}
