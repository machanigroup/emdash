import type { Kysely } from "kysely";

import { GLOBAL_UPLOAD_ALLOWLIST } from "../api/handlers/media-allowlist.js";
import { OptionsRepository } from "../database/repositories/options.js";
import type { Database } from "../database/types.js";
import type { Storage } from "../storage/types.js";
import { contentMatchesType, UPLOAD_SNIFF_BYTES } from "./content-sniff.js";
import { matchesMimeAllowlist, normalizeMime } from "./mime.js";
import { sanitizeSvg } from "./svg-sanitize.js";

export const UPLOAD_POLICY_OPTION = "emdash:upload_policy";

export interface UploadSizeLimit {
	/** A MIME type (`image/png`) or a type prefix ending in `/` (`video/`). */
	type: string;
	maxBytes: number;
}

/**
 * A site's own upload rules, stored in its options table.
 *
 * `allowedTypes` replaces the built-in default list and also bounds field-level
 * lists; null keeps the built-in default and leaves field lists as they are.
 */
export interface UploadPolicy {
	allowedTypes: string[] | null;
	sizeLimits: UploadSizeLimit[];
}

export const DEFAULT_UPLOAD_POLICY: UploadPolicy = { allowedTypes: null, sizeLimits: [] };

const TYPE_ENTRY_RE = /^[a-z0-9][a-z0-9!#$&^_+\-.]*\/(?:[a-z0-9][a-z0-9!#$&^_+\-.]*)?$/;

export function isUploadTypeEntry(entry: string): boolean {
	return TYPE_ENTRY_RE.test(entry);
}

function parsePolicy(value: unknown): UploadPolicy {
	if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_UPLOAD_POLICY;
	const raw = value as { allowedTypes?: unknown; sizeLimits?: unknown };
	const allowedTypes = Array.isArray(raw.allowedTypes)
		? raw.allowedTypes.filter(
				(entry): entry is string => typeof entry === "string" && isUploadTypeEntry(entry),
			)
		: null;
	const sizeLimits = Array.isArray(raw.sizeLimits)
		? raw.sizeLimits.filter(
				(limit): limit is UploadSizeLimit =>
					!!limit &&
					typeof limit === "object" &&
					typeof limit.type === "string" &&
					isUploadTypeEntry(limit.type) &&
					typeof limit.maxBytes === "number" &&
					Number.isSafeInteger(limit.maxBytes) &&
					limit.maxBytes > 0,
			)
		: [];
	return { allowedTypes, sizeLimits };
}

export async function loadUploadPolicy(db: Kysely<Database>): Promise<UploadPolicy> {
	const stored = await new OptionsRepository(db).get(UPLOAD_POLICY_OPTION);
	return parsePolicy(stored);
}

export async function saveUploadPolicy(
	db: Kysely<Database>,
	policy: UploadPolicy,
): Promise<UploadPolicy> {
	const normalized = parsePolicy(policy);
	await new OptionsRepository(db).set(UPLOAD_POLICY_OPTION, normalized);
	return normalized;
}

/**
 * Whether a resolved upload type may be stored on this site.
 *
 * A field's own list, when given, decides on its own unless the site has a
 * list, which every upload must also match.
 */
export function isUploadTypeAllowed(
	policy: UploadPolicy,
	mimeType: string,
	fieldAllowlist: readonly string[] | null,
): boolean {
	const base = fieldAllowlist ?? policy.allowedTypes ?? GLOBAL_UPLOAD_ALLOWLIST;
	if (!matchesMimeAllowlist(mimeType, base)) return false;
	return policy.allowedTypes === null || matchesMimeAllowlist(mimeType, policy.allowedTypes);
}

/**
 * The largest upload this site accepts for a type: the most specific size
 * limit that matches it (an exact type, then the longest prefix), capped by
 * the deployment-wide `maxUploadSize`.
 */
export function maxUploadSizeFor(
	policy: UploadPolicy,
	mimeType: string,
	deploymentMax: number,
): number {
	const normalized = normalizeMime(mimeType);
	let best: UploadSizeLimit | null = null;
	let bestScore = -1;
	for (const limit of policy.sizeLimits) {
		const score =
			limit.type === normalized
				? Number.MAX_SAFE_INTEGER
				: limit.type.endsWith("/") && normalized.startsWith(limit.type)
					? limit.type.length
					: -1;
		if (score > bestScore) {
			best = limit;
			bestScore = score;
		}
	}
	return best ? Math.min(best.maxBytes, deploymentMax) : deploymentMax;
}

export const SVG_MIME_TYPE = "image/svg+xml";

export type PreparedUpload =
	| { ok: true; bytes: Uint8Array }
	| { ok: false; code: "INVALID_TYPE"; message: string };

/**
 * Check a whole upload against the type it will be stored as. SVG is
 * sanitized and the cleaned bytes returned; any other type is returned as
 * given when its contents match the type.
 */
export function prepareUploadBytes(mimeType: string, bytes: Uint8Array): PreparedUpload {
	if (normalizeMime(mimeType) === SVG_MIME_TYPE) {
		let source: string;
		try {
			source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			return { ok: false, code: "INVALID_TYPE", message: "File is not a valid SVG image" };
		}
		const cleaned = sanitizeSvg(source);
		if (cleaned === null) {
			return { ok: false, code: "INVALID_TYPE", message: "File is not a valid SVG image" };
		}
		return { ok: true, bytes: new TextEncoder().encode(cleaned) };
	}
	if (bytes.byteLength > 0 && !contentMatchesType(normalizeMime(mimeType), bytes)) {
		return {
			ok: false,
			code: "INVALID_TYPE",
			message: "File contents do not match its file type",
		};
	}
	return { ok: true, bytes };
}

/** The first bytes of a stored object, enough for {@link contentMatchesType}. */
export async function readLeadingBytes(
	storage: Pick<Storage, "download">,
	key: string,
): Promise<Uint8Array> {
	const download = await storage.download(key, {
		range: { offset: 0, length: UPLOAD_SNIFF_BYTES },
	});
	const reader = download.body.getReader();
	const bytes = new Uint8Array(UPLOAD_SNIFF_BYTES);
	let received = 0;
	try {
		while (received < UPLOAD_SNIFF_BYTES) {
			const { done, value } = await reader.read();
			if (done) break;
			const take = Math.min(value.byteLength, UPLOAD_SNIFF_BYTES - received);
			bytes.set(value.subarray(0, take), received);
			received += take;
		}
	} finally {
		await reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
	return bytes.subarray(0, received);
}
