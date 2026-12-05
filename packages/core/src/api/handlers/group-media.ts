/**
 * The Group library: media every site of a multi-site deployment can pick
 * from, kept in its own storage, with a folder per company and a brand kit for
 * each company.
 *
 * Deployment Admins and named brand admins add, edit, replace and delete
 * assets. Everyone else picks from it on the sites they work on, and only
 * sees assets their site's company may use. Content stores a pick as
 * `{ provider: "group", id, src }`, so each site's media usage index records
 * where an asset is used.
 */

import { hasPermission } from "@emdash-cms/auth";
import { type ExpressionBuilder, type Expression, type SqlBool, sql } from "kysely";
import { ulid } from "ulidx";

import { MediaUsageRepository } from "../../database/repositories/media-usage.js";
import {
	decodeCursor,
	encodeCursor,
	InvalidCursorError,
} from "../../database/repositories/types.js";
import { normalizeMime, resolveUploadMimeType } from "../../media/mime.js";
import { generatePlaceholder, readDimensions } from "../../media/placeholder.js";
import { prepareUploadBytes } from "../../media/upload-policy.js";
import { findControlPlaneUser } from "../../multisite/identity.js";
import { getSite } from "../../multisite/repository.js";
import type { BrandRole, BrandTokenKind, ControlPlaneDatabase } from "../../multisite/types.js";
import type { Storage } from "../../storage/types.js";
import type { ApiResult } from "../types.js";
import type { MultiSiteActor, MultiSiteHandlerContext } from "./multisite.js";
import { siteRole } from "./shared-media.js";

/** The provider id content stores for a Group library pick. */
export const GROUP_MEDIA_PROVIDER = "group";

export const BRAND_ROLES: readonly BrandRole[] = ["logo_light", "logo_dark", "icon", "photography"];

/** File types the Group library accepts. SVG is cleaned on upload, as logos often are SVG. */
export const GROUP_MEDIA_TYPES: readonly string[] = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/avif",
	"image/svg+xml",
	"video/mp4",
	"video/webm",
	"application/pdf",
];

const WHITESPACE_RUN = /\s+/g;
const ABSOLUTE_HTTP_URL = /^https?:\/\//i;
const SIMPLE_EXTENSION = /^[a-z0-9]{1,8}$/;
const NOT_ALPHANUMERIC = /[^a-z0-9]/g;
const LIKE_WILDCARDS = /[%_]/g;
const LIKE_SPECIALS = /[!%_]/g;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_TAGS = 30;

export interface GroupLibraryDeps {
	ctx: MultiSiteHandlerContext;
	/** The Group library's storage, or null when the deployment has none configured. */
	storage: Storage | null;
	/** The largest upload this deployment accepts, in bytes. */
	maxUploadSize?: number;
	now?: () => Date;
}

export interface GroupMediaItem {
	id: string;
	filename: string;
	mimeType: string;
	size: number | null;
	width: number | null;
	height: number | null;
	/** Absolute URL of the file. */
	url: string;
	storageKey: string;
	alt: string | null;
	caption: string | null;
	photographer: string | null;
	credit: string | null;
	licence: string | null;
	licenceExpiresAt: string | null;
	/** Whether the licence has ended. Pickers warn before such an asset is used. */
	expired: boolean;
	/** The company folder, or null for group-wide assets. */
	orgId: string | null;
	orgName: string | null;
	brandRole: BrandRole | null;
	tags: string[];
	/** Companies allowed to use the asset; empty means every company. */
	allowedOrgIds: string[];
	blurhash: string | null;
	dominantColor: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface GroupMediaListParams {
	q?: string;
	tag?: string;
	/** A company folder, or `group` for group-wide assets. */
	folder?: string;
	brandRole?: BrandRole | "any";
	expired?: boolean;
	mimeType?: string;
	/** Lists only what this site's company may use, for its media picker. */
	siteId?: string;
	cursor?: string;
	limit?: number;
}

export interface GroupMediaList {
	items: GroupMediaItem[];
	nextCursor?: string;
	totalCount: number;
}

export interface GroupMediaSiteUsage {
	siteId: string;
	siteName: string;
	entries: Array<{ collection: string; contentId: string; title: string | null }>;
}

export interface GroupMediaUsage {
	sites: GroupMediaSiteUsage[];
	/** Entries across every site. */
	total: number;
}

export interface BrandAdmin {
	userId: string;
	name: string | null;
	email: string;
	addedAt: string;
}

export interface GroupLibraryOverview {
	/** Whether the deployment has a Group library storage. */
	configured: boolean;
	/** Whether the viewer may add, edit and delete assets. */
	canManage: boolean;
	/** Whether the viewer is a Deployment Admin, who names brand admins. */
	isDeploymentAdmin: boolean;
	orgs: Array<{ id: string; name: string; assetCount: number }>;
	groupAssetCount: number;
	tags: string[];
	admins?: BrandAdmin[];
}

export interface GroupMediaUpdate {
	alt?: string | null;
	caption?: string | null;
	photographer?: string | null;
	credit?: string | null;
	licence?: string | null;
	licenceExpiresAt?: string | null;
	orgId?: string | null;
	brandRole?: BrandRole | null;
	tags?: string[];
	allowedOrgIds?: string[];
}

export interface GroupMediaBulkUpdate {
	ids: string[];
	addTags?: string[];
	removeTags?: string[];
	photographer?: string | null;
	credit?: string | null;
	licence?: string | null;
	licenceExpiresAt?: string | null;
	orgId?: string | null;
	allowedOrgIds?: string[];
}

export interface BrandToken {
	name: string;
	value: string;
}

export interface BrandKit {
	orgId: string;
	orgName: string;
	colours: BrandToken[];
	fonts: BrandToken[];
	/** Logos, icons and approved photography in the company's folder. */
	assets: GroupMediaItem[];
}

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(
	code: string,
	message: string,
	status?: number,
	details?: Record<string, unknown>,
): Failure {
	const error = details ? { code, message, details } : { code, message };
	return status ? { success: false, error, status } : { success: false, error };
}

const nowIso = (deps: GroupLibraryDeps) => (deps.now?.() ?? new Date()).toISOString();
const today = (deps: GroupLibraryDeps) => nowIso(deps).slice(0, 10);

/** Tags are matched without regard to case or surrounding space. */
export function normalizeTag(tag: string): string {
	return tag.trim().replace(WHITESPACE_RUN, " ").toLowerCase().slice(0, 60);
}

function normalizeTags(tags: readonly string[]): string[] {
	return [...new Set(tags.map(normalizeTag).filter(Boolean))].slice(0, MAX_TAGS);
}

/** The absolute URL a Group library file is served from. */
export function groupMediaFileUrl(
	storage: Pick<Storage, "getPublicUrl"> | null,
	adminUrl: string | undefined,
	storageKey: string,
): string {
	const publicUrl = storage?.getPublicUrl(storageKey);
	if (publicUrl && ABSOLUTE_HTTP_URL.test(publicUrl)) return publicUrl;
	const path = `/_emdash/api/multisite/group-media/file/${storageKey
		.split("/")
		.map(encodeURIComponent)
		.join("/")}`;
	return adminUrl ? new URL(path, adminUrl).href : path;
}

export async function isDeploymentAdmin(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
): Promise<boolean> {
	const user = await findControlPlaneUser(ctx.accounts, actor.id);
	return !!user && !user.disabled && hasPermission({ role: user.role }, "sites:manage");
}

/** Whether the person may add to, edit and delete from the Group library. */
export async function canManageGroupLibrary(
	ctx: MultiSiteHandlerContext,
	actor: MultiSiteActor,
): Promise<boolean> {
	if (await isDeploymentAdmin(ctx, actor)) return true;
	const row = await ctx.controlPlane
		.selectFrom("_emdash_brand_admins")
		.select("user_id")
		.where("user_id", "=", actor.id)
		.executeTakeFirst();
	if (!row) return false;
	const user = await findControlPlaneUser(ctx.accounts, actor.id);
	return !!user && !user.disabled;
}

async function requireManager(deps: GroupLibraryDeps, actor: MultiSiteActor) {
	return (await canManageGroupLibrary(deps.ctx, actor))
		? null
		: fail(
				"FORBIDDEN",
				"Only Deployment Admins and brand admins can change the Group library",
				403,
			);
}

const MEDIA_COLUMNS = [
	"_emdash_group_media.id",
	"_emdash_group_media.org_id",
	"_emdash_group_media.brand_role",
	"_emdash_group_media.filename",
	"_emdash_group_media.mime_type",
	"_emdash_group_media.size",
	"_emdash_group_media.width",
	"_emdash_group_media.height",
	"_emdash_group_media.storage_key",
	"_emdash_group_media.alt",
	"_emdash_group_media.caption",
	"_emdash_group_media.photographer",
	"_emdash_group_media.credit",
	"_emdash_group_media.licence",
	"_emdash_group_media.licence_expires_at",
	"_emdash_group_media.blurhash",
	"_emdash_group_media.dominant_color",
	"_emdash_group_media.created_at",
	"_emdash_group_media.updated_at",
] as const;

function selectMedia(db: MultiSiteHandlerContext["controlPlane"]) {
	return db
		.selectFrom("_emdash_group_media")
		.leftJoin("_emdash_orgs", "_emdash_orgs.id", "_emdash_group_media.org_id")
		.select([...MEDIA_COLUMNS, "_emdash_orgs.name as org_name"]);
}

type GroupMediaRow = Awaited<ReturnType<ReturnType<typeof selectMedia>["execute"]>>[number];

async function hydrate(deps: GroupLibraryDeps, rows: GroupMediaRow[]): Promise<GroupMediaItem[]> {
	if (rows.length === 0) return [];
	const ids = rows.map((row) => row.id);
	const [tags, orgs] = await Promise.all([
		deps.ctx.controlPlane
			.selectFrom("_emdash_group_media_tags")
			.select(["media_id", "tag"])
			.where("media_id", "in", ids)
			.orderBy("tag")
			.execute(),
		deps.ctx.controlPlane
			.selectFrom("_emdash_group_media_orgs")
			.select(["media_id", "org_id"])
			.where("media_id", "in", ids)
			.execute(),
	]);
	const day = today(deps);
	return rows.map((row) => ({
		id: row.id,
		filename: row.filename,
		mimeType: row.mime_type,
		size: row.size,
		width: row.width,
		height: row.height,
		url: groupMediaFileUrl(deps.storage, deps.ctx.config.adminUrl, row.storage_key),
		storageKey: row.storage_key,
		alt: row.alt,
		caption: row.caption,
		photographer: row.photographer,
		credit: row.credit,
		licence: row.licence,
		licenceExpiresAt: row.licence_expires_at,
		expired: row.licence_expires_at !== null && row.licence_expires_at < day,
		orgId: row.org_id,
		orgName: row.org_name,
		brandRole: row.brand_role,
		tags: tags.filter((tag) => tag.media_id === row.id).map((tag) => tag.tag),
		allowedOrgIds: orgs.filter((org) => org.media_id === row.id).map((org) => org.org_id),
		blurhash: row.blurhash,
		dominantColor: row.dominant_color,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	}));
}

type MediaExpressions = ExpressionBuilder<ControlPlaneDatabase, "_emdash_group_media">;

function escapeLike(value: string): string {
	return value.replace(LIKE_SPECIALS, (match) => `!${match}`);
}

function filterConditions(
	eb: MediaExpressions,
	params: GroupMediaListParams,
	day: string,
	usableBy: string | null,
): Expression<SqlBool>[] {
	const conditions: Expression<SqlBool>[] = [];
	const q = params.q?.trim().toLowerCase();
	if (q) {
		const pattern = `%${escapeLike(q)}%`;
		const like = (column: string) =>
			sql<SqlBool>`lower(coalesce(${sql.ref(column)}, '')) like ${pattern} escape '!'`;
		conditions.push(
			eb.or([
				like("_emdash_group_media.filename"),
				like("_emdash_group_media.alt"),
				like("_emdash_group_media.caption"),
				like("_emdash_group_media.photographer"),
				like("_emdash_group_media.credit"),
				like("_emdash_group_media.licence"),
				eb.exists(
					eb
						.selectFrom("_emdash_group_media_tags as t")
						.select("t.media_id")
						.whereRef("t.media_id", "=", "_emdash_group_media.id")
						.where(sql<SqlBool>`t.tag like ${pattern} escape '!'`),
				),
			]),
		);
	}
	if (params.tag) {
		conditions.push(
			eb.exists(
				eb
					.selectFrom("_emdash_group_media_tags as t")
					.select("t.media_id")
					.whereRef("t.media_id", "=", "_emdash_group_media.id")
					.where("t.tag", "=", normalizeTag(params.tag)),
			),
		);
	}
	if (params.folder === "group") conditions.push(eb("_emdash_group_media.org_id", "is", null));
	else if (params.folder) conditions.push(eb("_emdash_group_media.org_id", "=", params.folder));
	if (params.brandRole === "any") {
		conditions.push(eb("_emdash_group_media.brand_role", "is not", null));
	} else if (params.brandRole) {
		conditions.push(eb("_emdash_group_media.brand_role", "=", params.brandRole));
	}
	if (params.expired) {
		conditions.push(eb("_emdash_group_media.licence_expires_at", "<", day));
	}
	const types = (params.mimeType ?? "")
		.split(",")
		.map((type) => normalizeMime(type.trim()))
		.filter(Boolean);
	if (types.length > 0) {
		conditions.push(
			eb.or(
				types.map((type) =>
					type.endsWith("/")
						? eb("_emdash_group_media.mime_type", "like", `${type.replace(LIKE_WILDCARDS, "")}%`)
						: eb("_emdash_group_media.mime_type", "=", type),
				),
			),
		);
	}
	if (usableBy !== null) {
		conditions.push(
			eb.or([
				eb.not(
					eb.exists(
						eb
							.selectFrom("_emdash_group_media_orgs as a")
							.select("a.media_id")
							.whereRef("a.media_id", "=", "_emdash_group_media.id"),
					),
				),
				eb.exists(
					eb
						.selectFrom("_emdash_group_media_orgs as a")
						.select("a.media_id")
						.whereRef("a.media_id", "=", "_emdash_group_media.id")
						.where("a.org_id", "=", usableBy),
				),
			]),
		);
	}
	return conditions;
}

/**
 * Who may read the library: anyone with media access on `siteId`, limited to
 * what the site's company may use, or a Group library manager.
 */
async function readScope(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	siteId: string | undefined,
): Promise<{ usableBy: string | null } | Failure> {
	if (siteId) {
		const site = await getSite(deps.ctx.controlPlane, siteId);
		const role = site?.status === "active" ? await siteRole(deps.ctx, actor, siteId) : null;
		if (!site || role === null) return fail("NOT_FOUND", "Site not found", 404);
		if (!hasPermission({ role }, "media:read")) {
			return fail("FORBIDDEN", "Insufficient permissions", 403);
		}
		return { usableBy: site.orgId };
	}
	const denied = await requireManager(deps, actor);
	return denied ?? { usableBy: null };
}

export async function handleGroupMediaList(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	params: GroupMediaListParams,
): Promise<ApiResult<GroupMediaList>> {
	try {
		const scope = await readScope(deps, actor, params.siteId);
		if ("success" in scope) return scope;
		const limit = Math.min(MAX_LIMIT, Math.max(1, params.limit ?? DEFAULT_LIMIT));
		const day = today(deps);
		const where = (eb: MediaExpressions) =>
			eb.and(filterConditions(eb, params, day, scope.usableBy));

		let query = selectMedia(deps.ctx.controlPlane)
			.where(where)
			.orderBy("_emdash_group_media.created_at", "desc")
			.orderBy("_emdash_group_media.id", "desc")
			.limit(limit + 1);
		if (params.cursor) {
			const { orderValue, id } = decodeCursor(params.cursor);
			query = query.where((eb) =>
				eb.or([
					eb("_emdash_group_media.created_at", "<", orderValue),
					eb.and([
						eb("_emdash_group_media.created_at", "=", orderValue),
						eb("_emdash_group_media.id", "<", id),
					]),
				]),
			);
		}
		const [rows, count] = await Promise.all([
			query.execute(),
			deps.ctx.controlPlane
				.selectFrom("_emdash_group_media")
				.select((eb) => eb.fn.countAll<number>().as("count"))
				.where(where)
				.executeTakeFirst(),
		]);
		const page = rows.slice(0, limit);
		const last = page.at(-1);
		return {
			success: true,
			data: {
				items: await hydrate(deps, page),
				...(rows.length > limit && last
					? { nextCursor: encodeCursor(last.created_at, last.id) }
					: {}),
				totalCount: Number(count?.count ?? 0),
			},
		};
	} catch (error) {
		if (error instanceof InvalidCursorError) return fail("INVALID_CURSOR", error.message, 400);
		console.error("[emdash:group-library] listing failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to list the Group library", 500);
	}
}

async function findItem(deps: GroupLibraryDeps, id: string): Promise<GroupMediaItem | null> {
	const row = await selectMedia(deps.ctx.controlPlane)
		.where("_emdash_group_media.id", "=", id)
		.executeTakeFirst();
	if (!row) return null;
	const [item] = await hydrate(deps, [row]);
	return item ?? null;
}

/**
 * One asset. Anyone with media access on `siteId` can read the assets their
 * company may use; managers can read every asset.
 */
export async function handleGroupMediaGet(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	id: string,
	siteId?: string,
): Promise<ApiResult<{ item: GroupMediaItem }>> {
	try {
		const scope = await readScope(deps, actor, siteId);
		if ("success" in scope) return scope;
		const item = await findItem(deps, id);
		if (
			!item ||
			(scope.usableBy !== null &&
				item.allowedOrgIds.length > 0 &&
				!item.allowedOrgIds.includes(scope.usableBy))
		) {
			return fail("NOT_FOUND", "Asset not found", 404);
		}
		return { success: true, data: { item } };
	} catch (error) {
		console.error("[emdash:group-library] reading an asset failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to read the asset", 500);
	}
}

async function orgExists(deps: GroupLibraryDeps, orgId: string): Promise<boolean> {
	const row = await deps.ctx.controlPlane
		.selectFrom("_emdash_orgs")
		.select("id")
		.where("id", "=", orgId)
		.executeTakeFirst();
	return !!row;
}

async function unknownOrg(deps: GroupLibraryDeps, orgIds: readonly string[]): Promise<boolean> {
	const unique = [...new Set(orgIds)];
	if (unique.length === 0) return false;
	const rows = await deps.ctx.controlPlane
		.selectFrom("_emdash_orgs")
		.select("id")
		.where("id", "in", unique)
		.execute();
	return rows.length !== unique.length;
}

function storageKeyFor(filename: string, mimeType: string): string {
	const dot = filename.lastIndexOf(".");
	const fromName = dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
	const extension = SIMPLE_EXTENSION.test(fromName)
		? fromName
		: (mimeType.split("/")[1] ?? "").replace(NOT_ALPHANUMERIC, "") || "bin";
	return `group/${ulid()}.${extension}`;
}

interface PreparedFile {
	bytes: Uint8Array;
	mimeType: string;
	width: number | null;
	height: number | null;
	blurhash: string | null;
	dominantColor: string | null;
}

async function prepareFile(
	deps: GroupLibraryDeps,
	file: { bytes: Uint8Array; filename: string; mimeType: string },
): Promise<PreparedFile | Failure> {
	const mimeType = normalizeMime(resolveUploadMimeType(file.filename, file.mimeType));
	if (!GROUP_MEDIA_TYPES.includes(mimeType)) {
		return fail("INVALID_TYPE", "The Group library doesn't accept this file type", 415);
	}
	if (file.bytes.byteLength === 0) return fail("INVALID_FILE", "The file is empty", 400);
	if (deps.maxUploadSize && file.bytes.byteLength > deps.maxUploadSize) {
		return fail("FILE_TOO_LARGE", "The file is larger than this deployment accepts", 413);
	}
	const prepared = prepareUploadBytes(mimeType, file.bytes);
	if (!prepared.ok) return fail(prepared.code, prepared.message, 415);
	let width: number | null = null;
	let height: number | null = null;
	let blurhash: string | null = null;
	let dominantColor: string | null = null;
	if (mimeType.startsWith("image/")) {
		const size = readDimensions(prepared.bytes);
		width = size?.width ?? null;
		height = size?.height ?? null;
		const placeholder = await generatePlaceholder(
			prepared.bytes,
			mimeType,
			width && height ? { width, height } : undefined,
		).catch(() => null);
		blurhash = placeholder?.blurhash ?? null;
		dominantColor = placeholder?.dominantColor ?? null;
	}
	return { bytes: prepared.bytes, mimeType, width, height, blurhash, dominantColor };
}

export async function handleGroupMediaUpload(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	input: {
		bytes: Uint8Array;
		filename: string;
		mimeType: string;
		orgId?: string | null;
		brandRole?: BrandRole | null;
	},
): Promise<ApiResult<{ item: GroupMediaItem }>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		if (!deps.storage) {
			return fail("NOT_CONFIGURED", "This deployment has no Group library storage", 501);
		}
		if (input.orgId && !(await orgExists(deps, input.orgId))) {
			return fail("VALIDATION_ERROR", "Unknown company", 400);
		}
		const file = await prepareFile(deps, input);
		if ("success" in file) return file;
		const id = ulid();
		const storageKey = storageKeyFor(input.filename, file.mimeType);
		await deps.storage.upload({ key: storageKey, body: file.bytes, contentType: file.mimeType });
		const now = nowIso(deps);
		await deps.ctx.controlPlane
			.insertInto("_emdash_group_media")
			.values({
				id,
				org_id: input.orgId ?? null,
				brand_role: input.brandRole ?? null,
				filename: input.filename.slice(0, 255),
				mime_type: file.mimeType,
				size: file.bytes.byteLength,
				width: file.width,
				height: file.height,
				storage_key: storageKey,
				alt: null,
				caption: null,
				photographer: null,
				credit: null,
				licence: null,
				licence_expires_at: null,
				blurhash: file.blurhash,
				dominant_color: file.dominantColor,
				created_by: actor.id,
				created_at: now,
				updated_at: now,
			})
			.execute();
		const item = await findItem(deps, id);
		if (!item) return fail("GROUP_MEDIA_ERROR", "Failed to add the file", 500);
		return { success: true, data: { item } };
	} catch (error) {
		console.error("[emdash:group-library] upload failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to add the file", 500);
	}
}

function nullable(value: string | null | undefined): string | null | undefined {
	if (value === undefined) return undefined;
	const trimmed = value?.trim() ?? "";
	return trimmed ? trimmed : null;
}

async function replaceTags(deps: GroupLibraryDeps, id: string, tags: readonly string[]) {
	await deps.ctx.controlPlane
		.deleteFrom("_emdash_group_media_tags")
		.where("media_id", "=", id)
		.execute();
	const values = normalizeTags(tags).map((tag) => ({ media_id: id, tag }));
	if (values.length > 0) {
		await deps.ctx.controlPlane.insertInto("_emdash_group_media_tags").values(values).execute();
	}
}

async function replaceAllowedOrgs(deps: GroupLibraryDeps, id: string, orgIds: readonly string[]) {
	await deps.ctx.controlPlane
		.deleteFrom("_emdash_group_media_orgs")
		.where("media_id", "=", id)
		.execute();
	const values = Array.from(new Set(orgIds), (orgId) => ({ media_id: id, org_id: orgId }));
	if (values.length > 0) {
		await deps.ctx.controlPlane.insertInto("_emdash_group_media_orgs").values(values).execute();
	}
}

interface ColumnChanges {
	alt?: string | null;
	caption?: string | null;
	photographer?: string | null;
	credit?: string | null;
	licence?: string | null;
	licence_expires_at?: string | null;
	org_id?: string | null;
	brand_role?: BrandRole | null;
}

function columnChanges(update: Omit<GroupMediaUpdate, "tags" | "allowedOrgIds">): ColumnChanges {
	const changes: ColumnChanges = {};
	const alt = nullable(update.alt);
	const caption = nullable(update.caption);
	const photographer = nullable(update.photographer);
	const credit = nullable(update.credit);
	const licence = nullable(update.licence);
	const licenceExpiresAt = nullable(update.licenceExpiresAt);
	if (alt !== undefined) changes.alt = alt;
	if (caption !== undefined) changes.caption = caption;
	if (photographer !== undefined) changes.photographer = photographer;
	if (credit !== undefined) changes.credit = credit;
	if (licence !== undefined) changes.licence = licence;
	if (licenceExpiresAt !== undefined) changes.licence_expires_at = licenceExpiresAt;
	if (update.orgId !== undefined) changes.org_id = update.orgId;
	if (update.brandRole !== undefined) changes.brand_role = update.brandRole;
	return changes;
}

export async function handleGroupMediaUpdate(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	id: string,
	update: GroupMediaUpdate,
): Promise<ApiResult<{ item: GroupMediaItem }>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		if (!(await findItem(deps, id))) return fail("NOT_FOUND", "Asset not found", 404);
		const orgIds = [...(update.orgId ? [update.orgId] : []), ...(update.allowedOrgIds ?? [])];
		if (await unknownOrg(deps, orgIds)) return fail("VALIDATION_ERROR", "Unknown company", 400);
		await deps.ctx.controlPlane
			.updateTable("_emdash_group_media")
			.set({ ...columnChanges(update), updated_at: nowIso(deps) })
			.where("id", "=", id)
			.execute();
		if (update.tags) await replaceTags(deps, id, update.tags);
		if (update.allowedOrgIds) await replaceAllowedOrgs(deps, id, update.allowedOrgIds);
		const item = await findItem(deps, id);
		return item ? { success: true, data: { item } } : fail("NOT_FOUND", "Asset not found", 404);
	} catch (error) {
		console.error("[emdash:group-library] update failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to save the asset", 500);
	}
}

/** Applies the same changes to several assets, such as a licence or a tag. */
export async function handleGroupMediaBulkUpdate(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	input: GroupMediaBulkUpdate,
): Promise<ApiResult<{ updated: number }>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		const ids = [...new Set(input.ids)];
		if (ids.length === 0) return { success: true, data: { updated: 0 } };
		const orgIds = [...(input.orgId ? [input.orgId] : []), ...(input.allowedOrgIds ?? [])];
		if (await unknownOrg(deps, orgIds)) return fail("VALIDATION_ERROR", "Unknown company", 400);
		const found = await deps.ctx.controlPlane
			.selectFrom("_emdash_group_media")
			.select("id")
			.where("id", "in", ids)
			.execute();
		const existing = found.map((row) => row.id);
		if (existing.length === 0) return { success: true, data: { updated: 0 } };
		await deps.ctx.controlPlane
			.updateTable("_emdash_group_media")
			.set({
				...columnChanges({
					photographer: input.photographer,
					credit: input.credit,
					licence: input.licence,
					licenceExpiresAt: input.licenceExpiresAt,
					orgId: input.orgId,
				}),
				updated_at: nowIso(deps),
			})
			.where("id", "in", existing)
			.execute();
		const removeTags = normalizeTags(input.removeTags ?? []);
		if (removeTags.length > 0) {
			await deps.ctx.controlPlane
				.deleteFrom("_emdash_group_media_tags")
				.where("media_id", "in", existing)
				.where("tag", "in", removeTags)
				.execute();
		}
		const addTags = normalizeTags(input.addTags ?? []);
		if (addTags.length > 0) {
			await deps.ctx.controlPlane
				.insertInto("_emdash_group_media_tags")
				.values(existing.flatMap((mediaId) => addTags.map((tag) => ({ media_id: mediaId, tag }))))
				.onConflict((conflict) => conflict.columns(["media_id", "tag"]).doNothing())
				.execute();
		}
		if (input.allowedOrgIds) {
			for (const mediaId of existing) {
				// oxlint-disable-next-line no-await-in-loop -- each asset's list is replaced on its own
				await replaceAllowedOrgs(deps, mediaId, input.allowedOrgIds);
			}
		}
		return { success: true, data: { updated: existing.length } };
	} catch (error) {
		console.error("[emdash:group-library] bulk update failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to save the assets", 500);
	}
}

/**
 * Where an asset is used on every active site, read from each site's media
 * usage index. Deleted entries don't count.
 */
export async function groupMediaUsage(
	ctx: MultiSiteHandlerContext,
	id: string,
): Promise<GroupMediaUsage> {
	const sites = await ctx.controlPlane
		.selectFrom("_emdash_sites")
		.select(["id", "name"])
		.where("status", "=", "active")
		.orderBy("name")
		.execute();
	const results = await Promise.all(
		sites.map(async (site): Promise<GroupMediaSiteUsage | null> => {
			const db = await ctx.siteDatabase(site.id);
			if (!db) return null;
			try {
				const records = await new MediaUsageRepository(db).findCurrentUsageByProviderAsset(
					GROUP_MEDIA_PROVIDER,
					id,
				);
				const entries = new Map<string, GroupMediaSiteUsage["entries"][number]>();
				for (const { source } of records) {
					if (source.sourceType !== "content" || source.contentDeletedAt) continue;
					if (!source.collectionSlug || !source.contentId) continue;
					const key = JSON.stringify([source.collectionSlug, source.contentId]);
					if (!entries.has(key)) {
						entries.set(key, {
							collection: source.collectionSlug,
							contentId: source.contentId,
							title: source.contentTitle,
						});
					}
				}
				return entries.size > 0
					? { siteId: site.id, siteName: site.name, entries: [...entries.values()] }
					: null;
			} catch (error) {
				console.error("[emdash:group-library] reading a site's media usage failed:", error);
				return null;
			}
		}),
	);
	const used = results.filter((result): result is GroupMediaSiteUsage => result !== null);
	return { sites: used, total: used.reduce((sum, site) => sum + site.entries.length, 0) };
}

export async function handleGroupMediaUsage(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	id: string,
): Promise<ApiResult<GroupMediaUsage>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		if (!(await findItem(deps, id))) return fail("NOT_FOUND", "Asset not found", 404);
		return { success: true, data: await groupMediaUsage(deps.ctx, id) };
	} catch (error) {
		console.error("[emdash:group-library] reading usage failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to read where the asset is used", 500);
	}
}

/** Deletes an asset and its file. Refused while any site uses it. */
export async function handleGroupMediaDelete(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	id: string,
): Promise<ApiResult<{ deleted: true }>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		const item = await findItem(deps, id);
		if (!item) return fail("NOT_FOUND", "Asset not found", 404);
		const usage = await groupMediaUsage(deps.ctx, id);
		if (usage.total > 0) {
			return fail(
				"IN_USE",
				"This asset is used on a site. Remove it from that content first.",
				409,
				{ usage },
			);
		}
		await deps.ctx.controlPlane.deleteFrom("_emdash_group_media").where("id", "=", id).execute();
		try {
			await deps.storage?.delete(item.storageKey);
		} catch (error) {
			console.error("[emdash:group-library] deleting a file failed:", error);
		}
		return { success: true, data: { deleted: true } };
	} catch (error) {
		console.error("[emdash:group-library] delete failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to delete the asset", 500);
	}
}

/**
 * Replaces an asset's file, keeping its id and URL, so every use on every
 * site shows the new file. The new file must be the same type.
 */
export async function handleGroupMediaReplace(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	id: string,
	input: { bytes: Uint8Array; filename: string; mimeType: string },
): Promise<ApiResult<{ item: GroupMediaItem }>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		if (!deps.storage) {
			return fail("NOT_CONFIGURED", "This deployment has no Group library storage", 501);
		}
		const existing = await findItem(deps, id);
		if (!existing) return fail("NOT_FOUND", "Asset not found", 404);
		const file = await prepareFile(deps, input);
		if ("success" in file) return file;
		if (file.mimeType !== existing.mimeType) {
			return fail("INVALID_TYPE", "Replace a file with one of the same type", 415);
		}
		await deps.storage.upload({
			key: existing.storageKey,
			body: file.bytes,
			contentType: file.mimeType,
			cacheControl: "public, max-age=0, must-revalidate",
		});
		await deps.ctx.controlPlane
			.updateTable("_emdash_group_media")
			.set({
				size: file.bytes.byteLength,
				width: file.width,
				height: file.height,
				blurhash: file.blurhash,
				dominant_color: file.dominantColor,
				updated_at: nowIso(deps),
			})
			.where("id", "=", id)
			.execute();
		const item = await findItem(deps, id);
		return item ? { success: true, data: { item } } : fail("NOT_FOUND", "Asset not found", 404);
	} catch (error) {
		console.error("[emdash:group-library] replace failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to replace the file", 500);
	}
}

async function listBrandAdmins(deps: GroupLibraryDeps): Promise<BrandAdmin[]> {
	const rows = await deps.ctx.controlPlane
		.selectFrom("_emdash_brand_admins")
		.select(["user_id", "added_at"])
		.orderBy("added_at")
		.execute();
	if (rows.length === 0) return [];
	const users = await deps.ctx.accounts
		.selectFrom("users")
		.select(["id", "name", "email"])
		.where(
			"id",
			"in",
			rows.map((row) => row.user_id),
		)
		.execute();
	return rows.flatMap((row) => {
		const user = users.find((candidate) => candidate.id === row.user_id);
		return user
			? [{ userId: row.user_id, name: user.name, email: user.email, addedAt: row.added_at }]
			: [];
	});
}

export async function handleGroupLibraryOverview(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
): Promise<ApiResult<GroupLibraryOverview>> {
	try {
		const [deploymentAdmin, canManage] = await Promise.all([
			isDeploymentAdmin(deps.ctx, actor),
			canManageGroupLibrary(deps.ctx, actor),
		]);
		if (!canManage) {
			return {
				success: true,
				data: {
					configured: deps.storage !== null,
					canManage: false,
					isDeploymentAdmin: false,
					orgs: [],
					groupAssetCount: 0,
					tags: [],
				},
			};
		}
		const [orgs, counts, tags] = await Promise.all([
			deps.ctx.controlPlane
				.selectFrom("_emdash_orgs")
				.select(["id", "name"])
				.orderBy("name")
				.execute(),
			deps.ctx.controlPlane
				.selectFrom("_emdash_group_media")
				.select((eb) => ["org_id", eb.fn.countAll<number>().as("count")])
				.groupBy("org_id")
				.execute(),
			deps.ctx.controlPlane
				.selectFrom("_emdash_group_media_tags")
				.select((eb) => ["tag", eb.fn.countAll<number>().as("count")])
				.groupBy("tag")
				.orderBy("count", "desc")
				.orderBy("tag")
				.limit(50)
				.execute(),
		]);
		const countFor = (orgId: string | null) =>
			Number(counts.find((row) => row.org_id === orgId)?.count ?? 0);
		return {
			success: true,
			data: {
				configured: deps.storage !== null,
				canManage,
				isDeploymentAdmin: deploymentAdmin,
				orgs: orgs.map((org) => ({ id: org.id, name: org.name, assetCount: countFor(org.id) })),
				groupAssetCount: countFor(null),
				tags: tags.map((row) => row.tag),
				...(deploymentAdmin ? { admins: await listBrandAdmins(deps) } : {}),
			},
		};
	} catch (error) {
		console.error("[emdash:group-library] overview failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to load the Group library", 500);
	}
}

async function requireDeploymentAdmin(deps: GroupLibraryDeps, actor: MultiSiteActor) {
	return (await isDeploymentAdmin(deps.ctx, actor))
		? null
		: fail("FORBIDDEN", "Only Deployment Admins can name brand admins", 403);
}

/** Names someone, by email, as a brand admin. */
export async function handleAddBrandAdmin(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	email: string,
): Promise<ApiResult<{ admins: BrandAdmin[] }>> {
	try {
		const denied = await requireDeploymentAdmin(deps, actor);
		if (denied) return denied;
		const user = await deps.ctx.accounts
			.selectFrom("users")
			.select(["id", "disabled"])
			.where(sql<SqlBool>`lower(email) = ${email.trim().toLowerCase()}`)
			.executeTakeFirst();
		if (!user || user.disabled) {
			return fail("NOT_FOUND", "No one with that email has an account on this admin", 404);
		}
		await deps.ctx.controlPlane
			.insertInto("_emdash_brand_admins")
			.values({ user_id: user.id, added_by: actor.id, added_at: nowIso(deps) })
			.onConflict((conflict) => conflict.column("user_id").doNothing())
			.execute();
		return { success: true, data: { admins: await listBrandAdmins(deps) } };
	} catch (error) {
		console.error("[emdash:group-library] adding a brand admin failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to add the brand admin", 500);
	}
}

export async function handleRemoveBrandAdmin(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	userId: string,
): Promise<ApiResult<{ admins: BrandAdmin[] }>> {
	try {
		const denied = await requireDeploymentAdmin(deps, actor);
		if (denied) return denied;
		await deps.ctx.controlPlane
			.deleteFrom("_emdash_brand_admins")
			.where("user_id", "=", userId)
			.execute();
		return { success: true, data: { admins: await listBrandAdmins(deps) } };
	} catch (error) {
		console.error("[emdash:group-library] removing a brand admin failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to remove the brand admin", 500);
	}
}

/**
 * A company's brand kit: colours, fonts, and the logos, icons and approved
 * photography in its folder. Readable by managers and by anyone with media
 * access on one of the company's sites.
 */
export async function handleGetBrandKit(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	orgId: string,
): Promise<ApiResult<BrandKit>> {
	try {
		const org = await deps.ctx.controlPlane
			.selectFrom("_emdash_orgs")
			.select(["id", "name"])
			.where("id", "=", orgId)
			.executeTakeFirst();
		if (!org) return fail("NOT_FOUND", "Company not found", 404);
		if (!(await canManageGroupLibrary(deps.ctx, actor))) {
			const sites = await deps.ctx.controlPlane
				.selectFrom("_emdash_sites")
				.select("id")
				.where("org_id", "=", orgId)
				.where("status", "=", "active")
				.execute();
			const roles = await Promise.all(sites.map((site) => siteRole(deps.ctx, actor, site.id)));
			if (!roles.some((role) => role !== null && hasPermission({ role }, "media:read"))) {
				return fail("NOT_FOUND", "Company not found", 404);
			}
		}
		const [tokens, rows] = await Promise.all([
			deps.ctx.controlPlane
				.selectFrom("_emdash_brand_kit_tokens")
				.select(["kind", "name", "value"])
				.where("org_id", "=", orgId)
				.orderBy("sort_order")
				.execute(),
			selectMedia(deps.ctx.controlPlane)
				.where("_emdash_group_media.org_id", "=", orgId)
				.where("_emdash_group_media.brand_role", "is not", null)
				.orderBy("_emdash_group_media.brand_role")
				.orderBy("_emdash_group_media.created_at", "desc")
				.limit(MAX_LIMIT)
				.execute(),
		]);
		const pick = (kind: BrandTokenKind) =>
			tokens
				.filter((token) => token.kind === kind)
				.map((token) => ({ name: token.name, value: token.value }));
		return {
			success: true,
			data: {
				orgId: org.id,
				orgName: org.name,
				colours: pick("colour"),
				fonts: pick("font"),
				assets: await hydrate(deps, rows),
			},
		};
	} catch (error) {
		console.error("[emdash:group-library] reading a brand kit failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to load the brand kit", 500);
	}
}

/** Replaces a company's brand colours and fonts. */
export async function handleSaveBrandKit(
	deps: GroupLibraryDeps,
	actor: MultiSiteActor,
	orgId: string,
	input: { colours: BrandToken[]; fonts: BrandToken[] },
): Promise<ApiResult<BrandKit>> {
	try {
		const denied = await requireManager(deps, actor);
		if (denied) return denied;
		if (!(await orgExists(deps, orgId))) return fail("NOT_FOUND", "Company not found", 404);
		await deps.ctx.controlPlane
			.deleteFrom("_emdash_brand_kit_tokens")
			.where("org_id", "=", orgId)
			.execute();
		const values = [
			...input.colours.map((token, index) => ({ kind: "colour" as const, token, index })),
			...input.fonts.map((token, index) => ({ kind: "font" as const, token, index })),
		].map(({ kind, token, index }) => ({
			id: ulid(),
			org_id: orgId,
			kind,
			name: token.name.trim(),
			value: token.value.trim(),
			sort_order: index,
		}));
		if (values.length > 0) {
			await deps.ctx.controlPlane.insertInto("_emdash_brand_kit_tokens").values(values).execute();
		}
		return await handleGetBrandKit(deps, actor, orgId);
	} catch (error) {
		console.error("[emdash:group-library] saving a brand kit failed:", error);
		return fail("GROUP_MEDIA_ERROR", "Failed to save the brand kit", 500);
	}
}
