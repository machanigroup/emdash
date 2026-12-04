import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import { OptionsRepository } from "../database/repositories/options.js";
import type { Database } from "../database/types.js";

export const REVIEW_SETTINGS_OPTION = "emdash:review_settings";
export const MAX_REQUIRED_APPROVALS = 5;
export const MAX_NAMED_REVIEWERS = 50;

const ROLE_LEVELS: ReadonlySet<number> = new Set(Object.values(Role));
const COLLECTION_SLUG_RE = /^[a-z][a-z0-9_]*$/;

/**
 * A site's review rules, stored in its own options table so each site of a
 * multi-site deployment keeps its own.
 */
export interface ReviewSettings {
	/** Distinct approvals an entry's current draft needs before it can be published. 0 turns reviews off. */
	requiredApprovals: number;
	/** Role levels that may approve, unless the collection names its reviewers. */
	approverRoles: number[];
	/** Collections whose approvals only the listed user IDs may give. */
	collectionReviewers: Record<string, string[]>;
	/** Whether the entry's author, or whoever submitted it, may approve it. */
	allowSelfApproval: boolean;
}

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = Object.freeze({
	requiredApprovals: 0,
	approverRoles: [Role.EDITOR, Role.ADMIN],
	collectionReviewers: {},
	allowSelfApproval: false,
});

export function normalizeReviewSettings(value: unknown): ReviewSettings {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { ...DEFAULT_REVIEW_SETTINGS };
	}
	const raw = value as Partial<Record<keyof ReviewSettings, unknown>>;
	const required =
		typeof raw.requiredApprovals === "number" && Number.isInteger(raw.requiredApprovals)
			? Math.min(Math.max(raw.requiredApprovals, 0), MAX_REQUIRED_APPROVALS)
			: DEFAULT_REVIEW_SETTINGS.requiredApprovals;
	const approverRoles = Array.isArray(raw.approverRoles)
		? [
				...new Set(
					raw.approverRoles.filter(
						(role): role is number => typeof role === "number" && ROLE_LEVELS.has(role),
					),
				),
			].toSorted((a, b) => a - b)
		: [...DEFAULT_REVIEW_SETTINGS.approverRoles];
	const collectionReviewers: Record<string, string[]> = {};
	if (raw.collectionReviewers && typeof raw.collectionReviewers === "object") {
		for (const [collection, ids] of Object.entries(raw.collectionReviewers)) {
			if (!COLLECTION_SLUG_RE.test(collection) || !Array.isArray(ids)) continue;
			const named = [
				...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0)),
			].slice(0, MAX_NAMED_REVIEWERS);
			if (named.length > 0) collectionReviewers[collection] = named;
		}
	}
	return {
		requiredApprovals: required,
		approverRoles,
		collectionReviewers,
		allowSelfApproval: raw.allowSelfApproval === true,
	};
}

export async function loadReviewSettings(db: Kysely<Database>): Promise<ReviewSettings> {
	return normalizeReviewSettings(await new OptionsRepository(db).get(REVIEW_SETTINGS_OPTION));
}

export async function saveReviewSettings(
	db: Kysely<Database>,
	settings: ReviewSettings,
): Promise<ReviewSettings> {
	const normalized = normalizeReviewSettings(settings);
	await new OptionsRepository(db).set(REVIEW_SETTINGS_OPTION, normalized);
	return normalized;
}
