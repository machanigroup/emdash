/**
 * The plugin store's catalog: the repositories it may read, the plugins found
 * in their releases, which of those the deployment admin approved, and the
 * encrypted GitHub token. All of it lives in the control-plane database.
 */

import { validatePluginBundle } from "@emdash-cms/registry-verification/bundle";
import { parse as parseJsonc } from "jsonc-parser";
import type { Kysely } from "kysely";

import { isNewerVersion } from "../api/handlers/update-check.js";
import type { ParsedEncryptionKey } from "../config/secrets.js";
import type { ControlPlaneDatabase, PluginStoreListingTable } from "../multisite/types.js";
import { pluginManifestSchema } from "../plugins/manifest-schema.js";
import {
	decryptPluginSetting,
	encryptPluginSetting,
	isEncryptedPluginSetting,
} from "../plugins/settings.js";
import { GitHubError, type GitHubRelease, type GitHubReleasesClient } from "./github.js";

const TOKEN_SETTING = "github_token";
const LAST_CHECK_SETTING = "last_check";
const TOKEN_ENVELOPE_ID = "emdash:plugin-store";
const TOKEN_ENVELOPE_KEY = "github-token";

/** How long a catalog check stays fresh before the store checks GitHub again. */
export const CATALOG_STALE_MS = 6 * 60 * 60 * 1000;
const MAX_RELEASE_NOTES = 20_000;

/** `<slug>@<version>`, the tag the plugin repositories release each plugin under. */
const RELEASE_TAG = /^([a-z0-9][a-z0-9-]{0,63})@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const PLUGIN_CONFIG_PATHS = (slug: string) => [
	`plugins/${slug}/emdash-plugin.jsonc`,
	"emdash-plugin.jsonc",
];

export interface StoreListing {
	slug: string;
	repo: string;
	name: string;
	description: string | null;
	latestVersion: string | null;
	tag: string | null;
	releaseUrl: string | null;
	releaseNotes: string | null;
	publishedAt: string | null;
	capabilities: string[];
	/** The routes the release's manifest declares; `public` ones answer without signing in. */
	routes: StoreRoute[];
	/** The Portable Text blocks the release's manifest declares. */
	blocks: StoreBlock[];
	error: string | null;
	approved: boolean;
	approvedAt: string | null;
	checkedAt: string | null;
}

export interface StoreRoute {
	name: string;
	public: boolean;
}

export interface StoreBlock {
	type: string;
	label: string;
}

interface ManifestSummary {
	capabilities: string[];
	routes: StoreRoute[];
	blocks: StoreBlock[];
}

export interface CatalogCheck {
	at: string;
	errors: Array<{ repo: string; code: string; message: string }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];

/**
 * The `capabilities` column holds the release's manifest summary as
 * `{ capabilities, routes, blocks }`. Listings read before routes and blocks
 * were recorded hold a plain capability array.
 */
function parseSummary(value: string | null): ManifestSummary {
	const empty: ManifestSummary = { capabilities: [], routes: [], blocks: [] };
	if (!value) return empty;
	try {
		const parsed: unknown = JSON.parse(value);
		if (Array.isArray(parsed)) return { ...empty, capabilities: strings(parsed) };
		if (!isRecord(parsed)) return empty;
		return {
			capabilities: strings(parsed.capabilities),
			routes: (Array.isArray(parsed.routes) ? parsed.routes : []).filter(
				(route): route is StoreRoute =>
					isRecord(route) && typeof route.name === "string" && typeof route.public === "boolean",
			),
			blocks: (Array.isArray(parsed.blocks) ? parsed.blocks : []).filter(
				(block): block is StoreBlock =>
					isRecord(block) && typeof block.type === "string" && typeof block.label === "string",
			),
		};
	} catch {
		return empty;
	}
}

function toListing(row: PluginStoreListingTable): StoreListing {
	return {
		slug: row.slug,
		repo: row.repo,
		name: row.name || row.slug,
		description: row.description,
		latestVersion: row.latest_version,
		tag: row.tag,
		releaseUrl: row.release_url,
		releaseNotes: row.release_notes,
		publishedAt: row.published_at,
		...parseSummary(row.capabilities),
		error: row.error,
		approved: row.approved === 1,
		approvedAt: row.approved_at,
		checkedAt: row.checked_at,
	};
}

// ── Settings and token ──────────────────────────────────────────

async function readSetting(db: Kysely<ControlPlaneDatabase>, name: string) {
	return (
		(await db
			.selectFrom("_emdash_plugin_store_settings")
			.selectAll()
			.where("name", "=", name)
			.executeTakeFirst()) ?? null
	);
}

async function writeSetting(
	db: Kysely<ControlPlaneDatabase>,
	name: string,
	value: string,
	updatedBy: string | null,
	now: Date,
): Promise<void> {
	const updatedAt = now.toISOString();
	await db
		.insertInto("_emdash_plugin_store_settings")
		.values({ name, value, updated_by: updatedBy, updated_at: updatedAt })
		.onConflict((oc) =>
			oc.column("name").doUpdateSet({ value, updated_by: updatedBy, updated_at: updatedAt }),
		)
		.execute();
}

export interface TokenStatus {
	configured: boolean;
	updatedAt: string | null;
	updatedBy: string | null;
}

export async function getTokenStatus(db: Kysely<ControlPlaneDatabase>): Promise<TokenStatus> {
	const row = await readSetting(db, TOKEN_SETTING);
	return row
		? { configured: true, updatedAt: row.updated_at, updatedBy: row.updated_by }
		: { configured: false, updatedAt: null, updatedBy: null };
}

export async function saveToken(
	db: Kysely<ControlPlaneDatabase>,
	token: string,
	updatedBy: string,
	now: Date,
	keys?: ParsedEncryptionKey[] | null,
): Promise<void> {
	const envelope = await encryptPluginSetting(TOKEN_ENVELOPE_ID, TOKEN_ENVELOPE_KEY, token, keys);
	await writeSetting(db, TOKEN_SETTING, JSON.stringify(envelope), updatedBy, now);
}

export async function removeToken(db: Kysely<ControlPlaneDatabase>): Promise<boolean> {
	const result = await db
		.deleteFrom("_emdash_plugin_store_settings")
		.where("name", "=", TOKEN_SETTING)
		.executeTakeFirst();
	return Number(result.numDeletedRows) > 0;
}

/** The decrypted token, or null when none is set. Throws when it can't be decrypted. */
export async function readToken(
	db: Kysely<ControlPlaneDatabase>,
	keys?: ParsedEncryptionKey[] | null,
): Promise<string | null> {
	const row = await readSetting(db, TOKEN_SETTING);
	if (!row) return null;
	const envelope: unknown = JSON.parse(row.value);
	if (!isEncryptedPluginSetting(envelope)) throw new Error("The stored token is not encrypted");
	return decryptPluginSetting(TOKEN_ENVELOPE_ID, TOKEN_ENVELOPE_KEY, envelope, keys);
}

export async function getLastCheck(db: Kysely<ControlPlaneDatabase>): Promise<CatalogCheck | null> {
	const row = await readSetting(db, LAST_CHECK_SETTING);
	if (!row) return null;
	try {
		const parsed: unknown = JSON.parse(row.value);
		if (!isRecord(parsed) || typeof parsed.at !== "string" || !Array.isArray(parsed.errors)) {
			return null;
		}
		const errors = parsed.errors.filter(
			(error): error is CatalogCheck["errors"][number] =>
				isRecord(error) &&
				typeof error.repo === "string" &&
				typeof error.code === "string" &&
				typeof error.message === "string",
		);
		return { at: parsed.at, errors };
	} catch {
		return null;
	}
}

export function isCheckStale(check: CatalogCheck | null, now: Date): boolean {
	return !check || now.getTime() - Date.parse(check.at) > CATALOG_STALE_MS;
}

// ── Repositories and listings ───────────────────────────────────

export async function listRepos(db: Kysely<ControlPlaneDatabase>) {
	const rows = await db
		.selectFrom("_emdash_plugin_store_repos")
		.selectAll()
		.orderBy("repo")
		.execute();
	return rows.map((row) => ({ repo: row.repo, addedAt: row.added_at, addedBy: row.added_by }));
}

export async function addRepo(
	db: Kysely<ControlPlaneDatabase>,
	repo: string,
	addedBy: string,
	now: Date,
): Promise<boolean> {
	const existing = await db
		.selectFrom("_emdash_plugin_store_repos")
		.select("repo")
		.where("repo", "=", repo)
		.executeTakeFirst();
	if (existing) return false;
	await db
		.insertInto("_emdash_plugin_store_repos")
		.values({ repo, added_by: addedBy, added_at: now.toISOString() })
		.onConflict((oc) => oc.column("repo").doNothing())
		.execute();
	return true;
}

/** Removes a repository and every listing found in it. */
export async function removeRepo(db: Kysely<ControlPlaneDatabase>, repo: string): Promise<boolean> {
	return db.transaction().execute(async (trx) => {
		await trx.deleteFrom("_emdash_plugin_store_listings").where("repo", "=", repo).execute();
		const result = await trx
			.deleteFrom("_emdash_plugin_store_repos")
			.where("repo", "=", repo)
			.executeTakeFirst();
		return Number(result.numDeletedRows) > 0;
	});
}

export async function listListings(
	db: Kysely<ControlPlaneDatabase>,
	options: { approvedOnly?: boolean } = {},
): Promise<StoreListing[]> {
	let query = db.selectFrom("_emdash_plugin_store_listings").selectAll().orderBy("slug");
	if (options.approvedOnly) query = query.where("approved", "=", 1);
	return (await query.execute()).map(toListing);
}

export async function getListing(
	db: Kysely<ControlPlaneDatabase>,
	slug: string,
): Promise<StoreListing | null> {
	const row = await db
		.selectFrom("_emdash_plugin_store_listings")
		.selectAll()
		.where("slug", "=", slug)
		.executeTakeFirst();
	return row ? toListing(row) : null;
}

export async function setApproval(
	db: Kysely<ControlPlaneDatabase>,
	slug: string,
	approved: boolean,
	actorId: string,
	now: Date,
): Promise<boolean> {
	const result = await db
		.updateTable("_emdash_plugin_store_listings")
		.set(
			approved
				? { approved: 1, approved_by: actorId, approved_at: now.toISOString() }
				: { approved: 0, approved_by: null, approved_at: null },
		)
		.where("slug", "=", slug)
		.executeTakeFirst();
	return Number(result.numUpdatedRows) > 0;
}

// ── Installing a release on a site ──────────────────────────────

export class StoreBundleError extends Error {
	constructor(
		readonly code: "NO_RELEASE" | "BUNDLE_MISSING" | "BUNDLE_CHANGED",
		message: string,
	) {
		super(message);
		this.name = "StoreBundleError";
	}
}

/**
 * Downloads the bundle of the release a listing was last read from, and checks
 * it is byte for byte the bundle the store read when the listing was approved.
 */
export async function downloadListedBundle(
	db: Kysely<ControlPlaneDatabase>,
	client: GitHubReleasesClient,
	slug: string,
): Promise<{ bytes: Uint8Array; version: string }> {
	const row = await db
		.selectFrom("_emdash_plugin_store_listings")
		.select(["repo", "tag", "latest_version", "bundle_sha256"])
		.where("slug", "=", slug)
		.executeTakeFirst();
	if (!row?.tag || !row.latest_version || !row.bundle_sha256) {
		throw new StoreBundleError("NO_RELEASE", "The store has no readable release of this plugin.");
	}
	const release = (await client.listReleases(row.repo)).find(
		(candidate) => candidate.tagName === row.tag,
	);
	const asset = release?.assets.find(
		(candidate) => candidate.name === `${slug}-${row.latest_version}.tar.gz`,
	);
	if (!asset) {
		throw new StoreBundleError("BUNDLE_MISSING", "The release no longer has its plugin bundle.");
	}
	const bytes = await client.downloadAsset(row.repo, asset.id);
	if ((await sha256Hex(bytes)) !== row.bundle_sha256) {
		throw new StoreBundleError(
			"BUNDLE_CHANGED",
			"The plugin bundle changed since the store read it. Check for releases and try again.",
		);
	}
	return { bytes, version: row.latest_version };
}

// ── Checking GitHub ─────────────────────────────────────────────

interface LatestRelease {
	slug: string;
	version: string;
	release: GitHubRelease;
}

/** The newest published release of each plugin in a repository's releases. */
export function latestReleases(releases: GitHubRelease[]): LatestRelease[] {
	const latest = new Map<string, LatestRelease>();
	for (const release of releases) {
		if (release.draft || release.prerelease) continue;
		const match = RELEASE_TAG.exec(release.tagName);
		const slug = match?.[1];
		const version = match?.[2];
		if (!slug || !version) continue;
		const current = latest.get(slug);
		if (!current || isNewerVersion(version, current.version)) {
			latest.set(slug, { slug, version, release });
		}
	}
	return [...latest.values()];
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
	return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function readPluginConfig(
	client: GitHubReleasesClient,
	repo: string,
	slug: string,
	tag: string,
): Promise<{ name: string | null; description: string | null }> {
	for (const path of PLUGIN_CONFIG_PATHS(slug)) {
		// oxlint-disable-next-line no-await-in-loop -- the second path is only read when the first is missing
		const text = await client.readFile(repo, path, tag);
		if (text === null) continue;
		const parsed: unknown = parseJsonc(text);
		if (!isRecord(parsed)) break;
		const config = parsed;
		if (config.slug !== slug) continue;
		return {
			name: typeof config.name === "string" ? config.name : null,
			description: typeof config.description === "string" ? config.description : null,
		};
	}
	return { name: null, description: null };
}

type ListingFields = Omit<
	PluginStoreListingTable,
	"slug" | "repo" | "approved" | "approved_by" | "approved_at" | "checked_at"
>;

/** Reads a release's bundle and the plugin's config, checking the bundle against the tag and digest. */
async function readRelease(
	client: GitHubReleasesClient,
	repo: string,
	latest: LatestRelease,
): Promise<ListingFields> {
	const { slug, version, release } = latest;
	const base: ListingFields = {
		name: null,
		description: null,
		latest_version: version,
		tag: release.tagName,
		release_url: release.htmlUrl,
		release_notes: release.body ? release.body.slice(0, MAX_RELEASE_NOTES) : null,
		published_at: release.publishedAt,
		capabilities: null,
		bundle_sha256: null,
		error: null,
	};
	const assetName = `${slug}-${version}.tar.gz`;
	const asset = release.assets.find((candidate) => candidate.name === assetName);
	if (!asset) return { ...base, error: `The release has no plugin bundle (${assetName}).` };

	const bytes = await client.downloadAsset(repo, asset.id);
	const sha256 = await sha256Hex(bytes);
	if (asset.digest && asset.digest !== `sha256:${sha256}`) {
		return { ...base, error: "The plugin bundle doesn't match the checksum GitHub recorded." };
	}
	const bundle = await validatePluginBundle(bytes, {
		expectedSlug: slug,
		expectedVersion: version,
	});
	if (!bundle.success) return { ...base, error: bundle.error.message };
	const manifest = pluginManifestSchema.safeParse(bundle.value.manifest);
	if (!manifest.success) {
		return {
			...base,
			error: "The plugin bundle's manifest isn't supported by this EmDash version.",
		};
	}
	const config = await readPluginConfig(client, repo, slug, release.tagName);
	return {
		...base,
		...config,
		capabilities: JSON.stringify({
			capabilities: manifest.data.capabilities ?? [],
			routes: manifest.data.routes.map((route) =>
				typeof route === "string"
					? { name: route, public: false }
					: { name: route.name, public: route.public === true },
			),
			blocks: (manifest.data.admin.portableTextBlocks ?? []).map((block) => ({
				type: block.type,
				label: block.label,
			})),
		} satisfies ManifestSummary),
		bundle_sha256: sha256,
	};
}

/**
 * Reads every allowed repository's releases and records the newest release of
 * each plugin. A release already read is not downloaded again. A plugin ID
 * already listed from another repository is skipped, so one repository can't
 * replace another's plugin. A new release of a plugin that isn't built in
 * needs approving again; sites that installed it keep the bundle they have.
 */
export async function checkCatalog(
	db: Kysely<ControlPlaneDatabase>,
	client: GitHubReleasesClient,
	now: Date,
	options: {
		/**
		 * Plugins whose approval carries over to a new release. Sites run a
		 * built-in plugin's build version, so only its listing is approved;
		 * any other plugin's new release needs approving again.
		 */
		keepsApproval?: (slug: string) => boolean;
	} = {},
): Promise<CatalogCheck> {
	const checkedAt = now.toISOString();
	const errors: CatalogCheck["errors"] = [];
	for (const { repo } of await listRepos(db)) {
		let releases: LatestRelease[];
		try {
			// oxlint-disable-next-line no-await-in-loop -- one repository at a time keeps within GitHub's limits
			releases = latestReleases(await client.listReleases(repo));
		} catch (error) {
			if (!(error instanceof GitHubError)) throw error;
			errors.push({ repo, code: error.code, message: error.message });
			continue;
		}
		for (const latest of releases) {
			// oxlint-disable-next-line no-await-in-loop -- sequential on purpose
			const existing = await db
				.selectFrom("_emdash_plugin_store_listings")
				.selectAll()
				.where("slug", "=", latest.slug)
				.executeTakeFirst();
			if (existing && existing.repo !== repo) continue;
			if (existing && existing.tag === latest.release.tagName && !existing.error) {
				// oxlint-disable-next-line no-await-in-loop -- sequential on purpose
				await db
					.updateTable("_emdash_plugin_store_listings")
					.set({ checked_at: checkedAt })
					.where("slug", "=", latest.slug)
					.execute();
				continue;
			}
			let fields: ListingFields;
			try {
				// oxlint-disable-next-line no-await-in-loop -- sequential on purpose
				fields = await readRelease(client, repo, latest);
			} catch (error) {
				if (!(error instanceof GitHubError)) throw error;
				errors.push({ repo, code: error.code, message: error.message });
				continue;
			}
			// oxlint-disable-next-line no-await-in-loop -- sequential on purpose
			await db
				.insertInto("_emdash_plugin_store_listings")
				.values({ slug: latest.slug, repo, ...fields, approved: 0, checked_at: checkedAt })
				.onConflict((oc) =>
					oc.column("slug").doUpdateSet({
						...fields,
						checked_at: checkedAt,
						...(existing &&
						existing.tag !== latest.release.tagName &&
						!options.keepsApproval?.(latest.slug)
							? { approved: 0, approved_by: null, approved_at: null }
							: {}),
					}),
				)
				.execute();
		}
	}
	const check = { at: checkedAt, errors };
	await writeSetting(db, LAST_CHECK_SETTING, JSON.stringify(check), null, now);
	return check;
}
