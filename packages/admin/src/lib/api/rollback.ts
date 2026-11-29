/**
 * Rolling an entry back to an earlier version from the audit log, on the
 * site being managed or, from the shared admin, on another site.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { DiffFieldDescriptor } from "../revision-diff/types.js";
import { API_BASE, apiFetch, parseApiResponse, throwResponseError } from "./client.js";
import type { ContentItem } from "./content.js";

export interface RollbackPreview {
	revision: {
		id: string;
		createdAt: string;
		publishedAt: string | null;
		author: { id: string; name: string | null } | null;
		data: Record<string, unknown>;
	};
	entry: {
		collection: string;
		id: string;
		locale: string | null;
		status: string;
		liveRevisionId: string | null;
		draftRevisionId: string | null;
	};
	/** What visitors see now, or null when the entry isn't published. */
	live: { revisionId: string | null; data: Record<string, unknown> } | null;
	collection: {
		label: string;
		labelSingular: string;
		titleField?: string;
		fields: Record<string, DiffFieldDescriptor>;
	} | null;
}

export interface RollbackTarget {
	revisionId: string;
	/** The site the version belongs to, from the shared admin. Omitted for the site being managed. */
	siteId?: string;
}

function rollbackUrl({ revisionId, siteId }: RollbackTarget): string {
	const revision = encodeURIComponent(revisionId);
	return siteId
		? `${API_BASE}/multisite/sites/${encodeURIComponent(siteId)}/revisions/${revision}/rollback`
		: `${API_BASE}/revisions/${revision}/rollback`;
}

export async function fetchRollbackPreview(target: RollbackTarget): Promise<RollbackPreview> {
	const response = await apiFetch(rollbackUrl(target));
	return parseApiResponse(response, i18n._(msg`Failed to load the version`));
}

/** Restores the version and, unless `publish` is false, publishes it. */
export async function rollBackToRevision(
	target: RollbackTarget,
	options: { publish: boolean },
): Promise<ContentItem> {
	const response = await apiFetch(rollbackUrl(target), {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ publish: options.publish }),
	});
	if (!response.ok) await throwResponseError(response, i18n._(msg`Failed to roll back`));
	const data = await parseApiResponse<{ item: ContentItem; _rev?: string }>(
		response,
		i18n._(msg`Failed to roll back`),
	);
	return { ...data.item, _rev: data._rev };
}
