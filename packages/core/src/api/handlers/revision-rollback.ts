/**
 * Rolling an entry back to an earlier version from the audit log: restoring
 * that version and, by default, publishing it in the same step. Admins only.
 *
 * The functions take a site's handlers rather than a database, because the
 * rollback goes through the site runtime's restore and publish so its hooks,
 * locks and audit log behave as they do for any other restore.
 */

import { canActOnOwn, hasPermission, type RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import type { Database } from "../../database/types.js";
import { findControlPlaneUser, syncSiteUser } from "../../multisite/identity.js";
import { getSite } from "../../multisite/repository.js";
import type { ContentRollbackInfo } from "../../plugins/types.js";
import type { ApiResult, ManifestFieldDescriptor } from "../types.js";
import { claimEntryLockForWrite } from "./entry-lock.js";
import { buildManifestCollections } from "./manifest.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";
import { siteRole } from "./shared-media.js";

interface LooseResult {
	success: boolean;
	data?: unknown;
	error?: { code: string; message: string; details?: Record<string, unknown> };
}

/** The parts of a site's handlers a rollback uses: `locals.emdash`, or a site's runtime. */
export interface RollbackSite {
	db: Kysely<Database>;
	handleRevisionGet(revisionId: string): Promise<LooseResult>;
	handleContentGet(collection: string, id: string): Promise<LooseResult>;
	handleRevisionRestore(
		revisionId: string,
		callerUserId: string,
		role?: RoleLevel,
		options?: { rollback?: ContentRollbackInfo },
	): Promise<LooseResult>;
	handleContentPublish(
		collection: string,
		id: string,
		options?: {
			actor?: { id: string; role: RoleLevel };
			origin?: { source: "api" };
		},
	): Promise<LooseResult>;
}

export interface RollbackUser {
	id: string;
	role: RoleLevel;
}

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
	/** The collection's label and fields, for describing the differences. Null when it has no schema row. */
	collection: {
		label: string;
		labelSingular: string;
		titleField?: string;
		fields: Record<string, ManifestFieldDescriptor>;
	} | null;
}

export interface RollbackOptions {
	/** Publish the version straight away. Otherwise it becomes the entry's draft. */
	publish: boolean;
	overrideLock?: boolean;
}

export interface RollbackResult {
	item: Record<string, unknown>;
	_rev?: string;
	collection: string;
	entryId: string;
	published: boolean;
}

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(
	code: string,
	message: string,
	status?: number,
	details?: Record<string, unknown>,
): Failure {
	return {
		success: false,
		error: { code, message, ...(details ? { details } : {}) },
		...(status ? { status } : {}),
	};
}

function failed(result: LooseResult, fallback: string): Failure {
	return fail(result.error?.code ?? "UNKNOWN_ERROR", result.error?.message ?? fallback);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
	return typeof value === "string" && value !== "" ? value : null;
}

function itemOf(result: LooseResult): Record<string, unknown> | null {
	return isRecord(result.data) && isRecord(result.data.item) ? result.data.item : null;
}

interface Located {
	revision: Record<string, unknown>;
	entry: Record<string, unknown>;
	collection: string;
	entryId: string;
}

/** The revision and the entry it belongs to, after checking the user may roll it back. */
async function locate(
	site: RollbackSite,
	user: RollbackUser,
	revisionId: string,
	publish: boolean,
): Promise<Located | Failure> {
	if (!hasPermission(user, "content:rollback")) {
		return fail("FORBIDDEN", "Insufficient permissions", 403);
	}
	const found = await site.handleRevisionGet(revisionId);
	if (!found.success) return failed(found, "Revision not found");
	const revision = itemOf(found);
	const collection = str(revision?.collection);
	const entryId = str(revision?.entryId);
	if (!revision || !collection || !entryId) {
		return fail("INVALID_REVISION", "Revision is missing collection or entry reference", 400);
	}
	const existing = await site.handleContentGet(collection, entryId);
	if (!existing.success) return failed(existing, "Content not found");
	const entry = itemOf(existing);
	if (!entry) return fail("NOT_FOUND", "Content not found");
	const authorId = str(entry.authorId) ?? "";
	if (!canActOnOwn(user, authorId, "content:edit_own", "content:edit_any")) {
		return fail("FORBIDDEN", "Insufficient permissions", 403);
	}
	if (publish && !canActOnOwn(user, authorId, "content:publish_own", "content:publish_any")) {
		return fail("FORBIDDEN", "Insufficient permissions", 403);
	}
	return { revision, entry, collection, entryId };
}

/**
 * The version a rollback would restore, who saved it, and what is live now,
 * so the confirmation can show the differences.
 */
export async function handleRevisionRollbackPreview(
	site: RollbackSite,
	user: RollbackUser,
	revisionId: string,
): Promise<ApiResult<RollbackPreview>> {
	try {
		const located = await locate(site, user, revisionId, false);
		if ("success" in located) return located;
		const { revision, entry, collection, entryId } = located;

		const liveRevisionId = str(entry.liveRevisionId);
		let live: RollbackPreview["live"] = null;
		if (liveRevisionId) {
			const liveRevision = await site.handleRevisionGet(liveRevisionId);
			const data = liveRevision.success ? itemOf(liveRevision)?.data : undefined;
			if (isRecord(data)) live = { revisionId: liveRevisionId, data };
		}
		if (!live && entry.status === "published" && isRecord(entry.data)) {
			live = { revisionId: liveRevisionId, data: entry.data };
		}

		const authorId = str(revision.authorId);
		const [author, collections] = await Promise.all([
			authorId
				? site.db
						.selectFrom("users")
						.select(["id", "name", "email"])
						.where("id", "=", authorId)
						.executeTakeFirst()
				: undefined,
			buildManifestCollections({}, site.db),
		]);
		const described = collections[collection];

		return {
			success: true,
			data: {
				revision: {
					id: revisionId,
					createdAt: str(revision.createdAt) ?? "",
					publishedAt: str(revision.publishedAt),
					author: author ? { id: author.id, name: author.name || author.email } : null,
					data: isRecord(revision.data) ? revision.data : {},
				},
				entry: {
					collection,
					id: entryId,
					locale: str(entry.locale),
					status: str(entry.status) ?? "draft",
					liveRevisionId,
					draftRevisionId: str(entry.draftRevisionId),
				},
				live,
				collection: described
					? {
							label: described.label,
							labelSingular: described.labelSingular,
							...(described.titleField ? { titleField: described.titleField } : {}),
							fields: described.fields,
						}
					: null,
			},
		};
	} catch (error) {
		console.error("[emdash:rollback] preparing a rollback failed:", error);
		return fail("ROLLBACK_ERROR", "Failed to load the version", 500);
	}
}

/**
 * Restores an earlier version of an entry and, with `publish`, publishes it,
 * telling `content:afterRevisionRestore` hooks it was a rollback and which
 * version it replaced.
 */
export async function handleRevisionRollback(
	site: RollbackSite,
	user: RollbackUser,
	revisionId: string,
	options: RollbackOptions,
): Promise<ApiResult<RollbackResult>> {
	try {
		const located = await locate(site, user, revisionId, options.publish);
		if ("success" in located) return located;
		const { entry, collection, entryId } = located;

		const refusal = await claimEntryLockForWrite(site.db, collection, entryId, user.id, {
			override: options.overrideLock,
		});
		if (refusal) {
			return fail(refusal.code, refusal.message, undefined, { ...refusal.details });
		}

		const replacedRevisionId = options.publish
			? str(entry.liveRevisionId)
			: (str(entry.draftRevisionId) ?? str(entry.liveRevisionId));
		const restored = await site.handleRevisionRestore(revisionId, user.id, user.role, {
			rollback: { replacedRevisionId, publish: options.publish },
		});
		if (!restored.success) return failed(restored, "Failed to restore the version");

		const outcome = options.publish
			? await site.handleContentPublish(collection, entryId, {
					actor: { id: user.id, role: user.role },
					origin: { source: "api" },
				})
			: restored;
		if (!outcome.success) return failed(outcome, "Failed to publish the version");
		const item = itemOf(outcome) ?? {};
		const rev = isRecord(outcome.data) ? str(outcome.data._rev) : null;
		return {
			success: true,
			data: {
				item,
				...(rev ? { _rev: rev } : {}),
				collection,
				entryId,
				published: options.publish,
			},
		};
	} catch (error) {
		console.error("[emdash:rollback] rolling back failed:", error);
		return fail("ROLLBACK_ERROR", "Failed to roll back", 500);
	}
}

/** Runs `fn` against one site of the deployment, or resolves null when the site isn't available. */
export type SiteRunner = <T>(
	siteId: string,
	fn: (site: RollbackSite) => Promise<T>,
) => Promise<T | null>;

/**
 * Runs a rollback step on another site from the shared admin, as the user with
 * the role they hold there. A site the user can't reach answers as not found,
 * so its existence isn't revealed; the account is copied into the site first,
 * as it is when they open the site's admin.
 */
export async function handleOnSiteAsMember<T>(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
	siteId: string,
	runOnSite: SiteRunner,
	fn: (site: RollbackSite, user: RollbackUser) => Promise<ApiResult<T>>,
): Promise<ApiResult<T>> {
	try {
		const site = await getSite(ctx.controlPlane, siteId);
		const role = site?.status === "active" ? await siteRole(ctx, actor, siteId) : null;
		if (!site || role === null) return fail("NOT_FOUND", "Site not found");
		if (!hasPermission({ role }, "content:rollback")) {
			return fail("FORBIDDEN", "Insufficient permissions", 403);
		}
		const account = await findControlPlaneUser(ctx.accounts, actor.id);
		if (!account || account.disabled) return fail("NOT_AUTHENTICATED", "Not authenticated", 401);
		const result = await runOnSite(siteId, async (siteHandlers) => {
			await syncSiteUser(siteHandlers.db, account, role);
			return fn(siteHandlers, { id: actor.id, role });
		});
		return result ?? fail("NOT_FOUND", "Site not found");
	} catch (error) {
		console.error("[emdash:multisite] acting on another site failed:", error);
		return fail("MULTISITE_ERROR", "Failed to reach the site", 500);
	}
}
