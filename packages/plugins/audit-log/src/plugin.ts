/**
 * Sandbox Entry Point -- Audit Log
 *
 * Canonical plugin implementation using the standard format.
 * Runs in both trusted (in-process) and sandboxed (isolate) modes.
 *
 * Note: The beforeSaveCache is module-scoped. In sandbox isolates that persist
 * across hook invocations within a request, this works correctly. In isolates
 * that don't persist, updates will be logged without "before" state (graceful
 * degradation -- the entry is still recorded).
 */

import type { PluginContext, SandboxedPlugin } from "emdash/plugin";

interface AuditEntry {
	timestamp: string;
	action:
		| "create"
		| "update"
		| "delete"
		| "publish"
		| "unpublish"
		| "schedule"
		| "unschedule"
		| "restore"
		| "restore_version"
		| "rollback"
		| "media:upload"
		| "media:delete";
	collection?: string;
	resourceId: string;
	resourceType: "content" | "media";
	userId?: string;
	changes?: {
		before?: Record<string, unknown>;
		after?: Record<string, unknown>;
	};
	metadata?: Record<string, unknown>;
}

// ── Helpers ──

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Coerce a content `id` to a string for use as a cache key or storage
 * lookup. Accepts strings and numbers (the canonical ID types);
 * everything else (objects, nulls, undefineds) becomes an empty string
 * so the caller's existence check (`if (contentId)`) skips the entry.
 */
function stringifyId(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return "";
}

function isAuditEntry(value: unknown): value is AuditEntry {
	return (
		isRecord(value) &&
		typeof value.timestamp === "string" &&
		typeof value.action === "string" &&
		typeof value.resourceId === "string" &&
		typeof value.resourceType === "string"
	);
}

// In-memory cache for content state before save/delete.
// Works within a single request lifecycle if the isolate persists.
const beforeSaveCache = new Map<string, unknown>();
const MAX_CACHED_STATES = 100;

function cacheBeforeState(key: string, value: unknown): void {
	beforeSaveCache.set(key, value);
	if (beforeSaveCache.size > MAX_CACHED_STATES) {
		const oldest = beforeSaveCache.keys().next().value;
		if (oldest !== undefined) beforeSaveCache.delete(oldest);
	}
}

type StateChangeAction = "publish" | "unpublish" | "schedule" | "unschedule" | "restore";

/** The entry's own name for the log: its title, else its name, else its slug. */
function entryTitle(content: Record<string, unknown>): string | undefined {
	const data = isRecord(content.data) ? content.data : {};
	for (const value of [data.title, data.name, content.slug]) {
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return undefined;
}

async function recordStateChange(
	action: StateChangeAction | "restore_version" | "rollback",
	event: { content: Record<string, unknown>; collection: string; actor?: { id: string } },
	ctx: PluginContext,
	extra: Record<string, unknown> = {},
): Promise<void> {
	const contentId = stringifyId(event.content.id);
	if (!contentId) return;
	const liveRevisionId =
		action === "publish" && typeof event.content.liveRevisionId === "string"
			? event.content.liveRevisionId
			: undefined;
	const entry: AuditEntry = {
		timestamp: new Date().toISOString(),
		action,
		collection: event.collection,
		resourceId: contentId,
		resourceType: "content",
		...(event.actor ? { userId: event.actor.id } : {}),
		metadata: {
			title: entryTitle(event.content),
			slug: event.content.slug,
			status: event.content.status,
			...(typeof event.content.locale === "string" ? { locale: event.content.locale } : {}),
			...(liveRevisionId ? { revisionId: liveRevisionId } : {}),
			...extra,
		},
	};
	try {
		await ctx.storage.entries!.put(`${Date.now()}-${contentId}-${action}`, entry);
	} catch (error) {
		ctx.log.error("Failed to persist entry", error);
	}
	ctx.log.info(`${action} content/${event.collection}/${contentId}`);
}

/** Names for the people in a page of entries, looked up once each. Unknown or removed accounts keep their ID. */
async function namesFor(entries: AuditEntry[], ctx: PluginContext): Promise<Map<string, string>> {
	const names = new Map<string, string>();
	const ids = [...new Set(entries.map((e) => e.userId).filter((id): id is string => Boolean(id)))];
	await Promise.all(
		ids.map(async (id) => {
			try {
				const user = await ctx.users?.get(id);
				names.set(id, user?.name || user?.email || id);
			} catch {
				names.set(id, id);
			}
		}),
	);
	return names;
}

/** What the Action column says, naming the restored version's date for a restore or rollback. */
function actionLabel(e: AuditEntry): string {
	const restoredFrom = e.metadata?.revisionCreatedAt;
	if (e.action === "restore_version" && typeof restoredFrom === "string") {
		return `Restored the version from ${formatTimestamp(restoredFrom)}`;
	}
	if (e.action === "rollback" && typeof restoredFrom === "string") {
		const when = formatTimestamp(restoredFrom);
		return e.metadata?.published === false
			? `Rolled back to the version from ${when}, as a draft`
			: `Rolled back to the version from ${when}`;
	}
	return ACTION_WORDS[e.action] ?? e.action;
}

const ACTION_WORDS: Record<AuditEntry["action"], string> = {
	create: "Created",
	update: "Edited",
	delete: "Deleted",
	publish: "Published",
	unpublish: "Unpublished",
	schedule: "Scheduled",
	unschedule: "Cancelled scheduling",
	restore: "Restored from the trash",
	restore_version: "Restored an earlier version",
	rollback: "Rolled back",
	"media:upload": "Uploaded",
	"media:delete": "Deleted a file",
};

const SENTENCES: Record<AuditEntry["action"], string> = {
	create: "{who} created {entry}",
	update: "{who} edited {entry}",
	delete: "{who} deleted {entry}",
	publish: "{who} published {entry}",
	unpublish: "{who} unpublished {entry}",
	schedule: "{who} scheduled {entry} to publish later",
	unschedule: "{who} cancelled the scheduled publishing of {entry}",
	restore: "{who} restored {entry} from the trash",
	restore_version: "{who} restored an earlier version of {entry}",
	rollback: "{who} rolled {entry} back to an earlier version",
	"media:upload": "{who} uploaded {entry}",
	"media:delete": "{who} deleted the file {entry}",
};

/** Who made a change: their name, or EmDash for changes nobody made by hand. */
function whoLabel(e: AuditEntry, names: Map<string, string>): string {
	return e.userId ? (names.get(e.userId) ?? e.userId) : "EmDash";
}

/**
 * Wraps a name or title in Unicode first-strong isolate marks, so an Arabic title in an English
 * sentence (or the reverse) keeps its own direction and doesn't reorder the words, quotes and
 * numbers around it.
 */
function isolate(text: string): string {
	return `\u2068${text}\u2069`;
}

/** A change in one sentence, such as `Priya published "Old news"`. */
function changeSentence(e: AuditEntry, names: Map<string, string>): string {
	const title = typeof e.metadata?.title === "string" ? e.metadata.title : undefined;
	const entry = title ? `“${isolate(title)}”` : e.resourceType === "media" ? "a file" : "an entry";
	const template = SENTENCES[e.action] ?? `{who}: ${e.action} {entry}`;
	const who = e.userId ? isolate(whoLabel(e, names)) : whoLabel(e, names);
	let sentence = template.replace("{who}", () => who).replace("{entry}", () => entry);
	const restoredFrom = e.metadata?.revisionCreatedAt;
	if (
		(e.action === "restore_version" || e.action === "rollback") &&
		typeof restoredFrom === "string"
	) {
		sentence += `, from ${formatTimestamp(restoredFrom)}`;
		if (e.action === "rollback" && e.metadata?.published === false) sentence += ", as a draft";
	}
	return sentence;
}

function formatTimestamp(value: string): string {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** A link that opens the published or restored version, read-only, with its changes. */
function versionLink(e: AuditEntry) {
	const revision = e.metadata?.revisionId;
	if (e.resourceType !== "content" || !e.collection || typeof revision !== "string") return null;
	const locale = typeof e.metadata?.locale === "string" ? e.metadata.locale : undefined;
	return {
		type: "link",
		label: "View version",
		appearance: "inline",
		target: {
			kind: "content",
			collection: e.collection,
			id: e.resourceId,
			revision,
			...(locale ? { locale } : {}),
		},
	};
}

const ADMIN_ROLE = 50;
const ROLLBACK_ACTIONS = new Set<AuditEntry["action"]>(["publish", "restore_version", "rollback"]);

/** The version a row's Roll back action restores: a rollback's offers the version it replaced. */
function rollbackTarget(e: AuditEntry): string | null {
	const key = e.action === "rollback" ? "replacedRevisionId" : "revisionId";
	const revision = e.metadata?.[key];
	return typeof revision === "string" && revision ? revision : null;
}

/** Which of the versions the rows' Roll back actions restore the site still keeps. */
async function keptRevisions(entries: AuditEntry[], ctx: PluginContext): Promise<Set<string>> {
	const kept = new Set<string>();
	const content = ctx.content;
	if (!content?.getRevision) return kept;
	const targets = new Map<string, AuditEntry>();
	for (const e of entries) {
		const revision = ROLLBACK_ACTIONS.has(e.action) ? rollbackTarget(e) : null;
		if (revision && e.collection && !targets.has(revision)) targets.set(revision, e);
	}
	await Promise.all(
		Array.from(targets, async ([revision, e]) => {
			try {
				if (await content.getRevision!(e.collection!, e.resourceId, revision)) kept.add(revision);
			} catch {
				// Unknown versions stay unavailable.
			}
		}),
	);
	return kept;
}

/** The Roll back action for a publish, restore or rollback row, disabled when its version is gone. */
function rollbackLink(e: AuditEntry, kept: Set<string>) {
	if (e.resourceType !== "content" || !e.collection || !ROLLBACK_ACTIONS.has(e.action)) return null;
	const revision = rollbackTarget(e);
	const label =
		e.action === "rollback" ? "Roll back to the replaced version" : "Roll back to this version";
	const locale = typeof e.metadata?.locale === "string" ? e.metadata.locale : undefined;
	const target = {
		kind: "content",
		collection: e.collection,
		id: e.resourceId,
		...(revision ? { revision, rollback: true } : {}),
		...(locale ? { locale } : {}),
	};
	if (!revision) {
		return {
			type: "link",
			label,
			appearance: "inline",
			target,
			disabledReason: "This entry was recorded without its version",
		};
	}
	if (!kept.has(revision)) {
		return {
			type: "link",
			label,
			appearance: "inline",
			target,
			disabledReason: "This version was removed before published versions were kept",
		};
	}
	return { type: "link", label, appearance: "inline", target };
}

// ── Plugin definition ──

export default {
	hooks: {
		"plugin:install": async (_event, ctx) => {
			ctx.log.info("Audit log plugin installed");
		},

		"plugin:activate": async (_event, ctx) => {
			ctx.log.info("Audit log plugin activated");
		},

		"plugin:deactivate": async (_event, ctx) => {
			ctx.log.info("Audit log plugin deactivated");
		},

		"plugin:uninstall": async (_event, ctx) => {
			ctx.log.info("Audit log plugin uninstalled");
		},

		"content:beforeSave": {
			handler: async (event, ctx) => {
				const contentId = stringifyId(event.id ?? event.content.id);
				if (!event.isNew && contentId) {
					try {
						if (ctx.content) {
							const existing = await ctx.content.get(event.collection, contentId);
							if (existing && isRecord(existing.data)) {
								cacheBeforeState(`${event.collection}:${contentId}`, existing.data);
							}
						}
					} catch {
						// Ignore -- best effort
					}
				}
				return event.content;
			},
		},

		"content:afterSave": {
			handler: async (event, ctx) => {
				const contentId = stringifyId(event.content.id);
				const cacheKey = `${event.collection}:${contentId}`;
				const before = beforeSaveCache.get(cacheKey);
				beforeSaveCache.delete(cacheKey);

				const beforeRecord = isRecord(before) ? before : undefined;
				const afterRecord = isRecord(event.content.data) ? event.content.data : undefined;

				const entry: AuditEntry = {
					timestamp: new Date().toISOString(),
					action: event.isNew ? "create" : "update",
					collection: event.collection,
					resourceId: contentId,
					resourceType: "content",
					...(event.actor ? { userId: event.actor.id } : {}),
					changes:
						beforeRecord || afterRecord ? { before: beforeRecord, after: afterRecord } : undefined,
					metadata: {
						title: entryTitle(event.content),
						slug: event.content.slug,
						status: event.content.status,
					},
				};

				try {
					await ctx.storage.entries!.put(`${Date.now()}-${contentId}`, entry);
				} catch (error) {
					ctx.log.error("Failed to persist entry", error);
				}

				const icon = event.isNew ? "+" : "~";
				ctx.log.info(`${icon} ${entry.action} content/${event.collection}/${contentId}`);
			},
		},

		"content:beforeDelete": {
			handler: async (event, ctx) => {
				if (ctx.content) {
					try {
						const existing = await ctx.content.get(event.collection, event.id);
						if (existing) {
							cacheBeforeState(`delete:${event.collection}:${event.id}`, existing);
						}
					} catch {
						// Ignore
					}
				}
				return true;
			},
		},

		"content:afterDelete": {
			handler: async (event, ctx) => {
				const cacheKey = `delete:${event.collection}:${event.id}`;
				const beforeData = beforeSaveCache.get(cacheKey);
				beforeSaveCache.delete(cacheKey);

				const beforeRecord = isRecord(beforeData) ? beforeData : undefined;
				const entry: AuditEntry = {
					timestamp: new Date().toISOString(),
					action: "delete",
					collection: event.collection,
					resourceId: event.id,
					resourceType: "content",
					changes: beforeRecord ? { before: beforeRecord } : undefined,
				};

				try {
					await ctx.storage.entries!.put(`${Date.now()}-${event.id}`, entry);
				} catch (error) {
					ctx.log.error("Failed to persist entry", error);
				}

				ctx.log.info(`- delete content/${event.collection}/${event.id}`);
			},
		},

		"content:afterPublish": {
			handler: async (event, ctx) => recordStateChange("publish", event, ctx),
		},

		"content:afterUnpublish": {
			handler: async (event, ctx) => recordStateChange("unpublish", event, ctx),
		},

		"content:afterSchedule": {
			handler: async (event, ctx) => recordStateChange("schedule", event, ctx),
		},

		"content:afterUnschedule": {
			handler: async (event, ctx) => recordStateChange("unschedule", event, ctx),
		},

		"content:afterRestore": {
			handler: async (event, ctx) => recordStateChange("restore", event, ctx),
		},

		"content:afterRevisionRestore": {
			handler: async (event, ctx) =>
				recordStateChange(event.rollback ? "rollback" : "restore_version", event, ctx, {
					revisionId: event.revision.id,
					revisionCreatedAt: event.revision.createdAt,
					revisionPublishedAt: event.revision.publishedAt,
					...(event.rollback
						? {
								replacedRevisionId: event.rollback.replacedRevisionId,
								published: event.rollback.publish,
							}
						: {}),
				}),
		},

		"media:afterUpload": {
			handler: async (event, ctx) => {
				const entry: AuditEntry = {
					timestamp: new Date().toISOString(),
					action: "media:upload",
					resourceId: event.media.id,
					resourceType: "media",
				};

				try {
					await ctx.storage.entries!.put(`${Date.now()}-${event.media.id}`, entry);
				} catch (error) {
					ctx.log.error("Failed to persist entry", error);
				}

				ctx.log.info(`+ media:upload media/${event.media.id}`);
			},
		},
	},

	routes: {
		// Block Kit admin handler -- returns plain block objects (no @emdash-cms/blocks import needed)
		admin: {
			handler: async (routeCtx, ctx) => {
				const interaction = routeCtx.input as {
					type: string;
					page?: string;
					action_id?: string;
					value?: { cursor?: string; page_size?: number; id?: string };
					query?: Record<string, string>;
				};

				const canRollBack = (routeCtx.user?.role ?? 0) >= ADMIN_ROLE;
				const state = readState(interaction.query);
				if (interaction.type === "page_load" && interaction.page === "/history") {
					return buildHistoryBlocks(ctx, state, canRollBack);
				}
				if (interaction.type === "page_load" && interaction.page === "widget:recent-activity") {
					return buildRecentBlocks(ctx);
				}
				if (interaction.type === "block_action" && interaction.action_id === "load-page") {
					const size = Number(interaction.value?.page_size);
					return buildHistoryBlocks(
						ctx,
						{
							pages: readCursors(interaction.value?.cursor),
							size: PAGE_SIZES.includes(size) ? size : state.size,
						},
						canRollBack,
					);
				}
				if (interaction.type === "block_action" && interaction.action_id === "open-entry") {
					const id = interaction.value?.id;
					return buildHistoryBlocks(
						ctx,
						{ ...state, entry: typeof id === "string" ? id : undefined },
						canRollBack,
					);
				}
				if (interaction.type === "block_action" && interaction.action_id === "close-entry") {
					return buildHistoryBlocks(ctx, { ...state, entry: undefined }, canRollBack);
				}
				return { blocks: [] };
			},
		},

		recent: {
			handler: async (_routeCtx, ctx) => {
				try {
					const result = await ctx.storage.entries!.query({
						orderBy: { timestamp: "desc" },
						limit: 5,
					});
					return {
						entries: result.items
							.filter((item: { id: string; data: unknown }) => isAuditEntry(item.data))
							.map((item: { id: string; data: unknown }) => ({
								id: item.id,
								...(item.data as AuditEntry),
							})),
					};
				} catch (error) {
					ctx.log.error("Failed to fetch recent entries", error);
					return { entries: [] };
				}
			},
		},

		history: {
			handler: async (routeCtx, ctx) => {
				try {
					const url = new URL(routeCtx.request.url);
					const limit = Math.min(parseInt(url.searchParams.get("limit") || "50", 10) || 50, 100);
					const cursor = url.searchParams.get("cursor") || undefined;

					const result = await ctx.storage.entries!.query({
						orderBy: { timestamp: "desc" },
						limit,
						cursor,
					});
					return {
						entries: result.items
							.filter((item: { id: string; data: unknown }) => isAuditEntry(item.data))
							.map((item: { id: string; data: unknown }) => ({
								id: item.id,
								...(item.data as AuditEntry),
							})),
						cursor: result.cursor,
						hasMore: result.hasMore,
					};
				} catch (error) {
					ctx.log.error("Failed to fetch history", error);
					return { entries: [], cursor: undefined, hasMore: false };
				}
			},
		},
	},
} satisfies SandboxedPlugin;

// ── Block Kit helpers (plain objects, no @emdash-cms/blocks import) ──

const PAGE_SIZES = [25, 50, 100];
const DEFAULT_PAGE_SIZE = 50;
const PAGE_QUERY_MAX_LENGTH = 512;

/**
 * Where the history page is, kept in the admin page's URL query: the cursors that led to the
 * current page (empty on the first), the page size and the change whose details are open.
 */
interface HistoryState {
	pages: string[];
	size: number;
	entry?: string;
}

type PageQuery = Record<string, string> | undefined;

function readCursors(value: unknown): string[] {
	if (typeof value !== "string" || !value) return [];
	try {
		const parsed: unknown = JSON.parse(value);
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === "string")
			: [];
	} catch {
		return [];
	}
}

function readState(query: PageQuery): HistoryState {
	const size = Number(query?.size);
	return {
		pages: readCursors(query?.pages),
		size: PAGE_SIZES.includes(size) ? size : DEFAULT_PAGE_SIZE,
		entry: query?.entry || undefined,
	};
}

function stateQuery(state: HistoryState): Record<string, string> {
	const query: Record<string, string> = {};
	const pages = JSON.stringify(state.pages);
	// A page query value holds at most 512 characters; deeper pages reload at the first page.
	if (state.pages.length > 0 && pages.length <= PAGE_QUERY_MAX_LENGTH) query.pages = pages;
	if (state.size !== DEFAULT_PAGE_SIZE) query.size = String(state.size);
	if (state.entry) query.entry = state.entry;
	return query;
}

async function loadPage(ctx: PluginContext, state: HistoryState) {
	const result = await ctx.storage.entries!.query({
		orderBy: { timestamp: "desc" },
		limit: state.size,
		cursor: state.pages.at(-1),
	});
	const entries = result.items
		.filter((item: { id: string; data: unknown }) => isAuditEntry(item.data))
		.map((item: { id: string; data: unknown }) => ({
			id: item.id,
			...(item.data as AuditEntry),
		}));
	let total: number | undefined;
	try {
		total = await ctx.storage.entries!.count?.();
	} catch {
		total = undefined;
	}
	return { entries, nextCursor: result.hasMore === false ? undefined : result.cursor, total };
}

/** The details panel of one change: what happened in words, its facts, and its versions. */
function entryPanel(
	e: AuditEntry & { id: string },
	names: Map<string, string>,
	kept: Set<string>,
	canRollBack: boolean,
) {
	const title = typeof e.metadata?.title === "string" ? e.metadata.title : undefined;
	const links = [versionLink(e), canRollBack ? rollbackLink(e, kept) : null].filter(
		(link): link is NonNullable<typeof link> => link !== null,
	);
	return {
		title: title ?? "Change",
		close_action_id: "close-entry",
		blocks: [
			{ type: "section", text: changeSentence(e, names) },
			{
				type: "fields",
				fields: [
					{ label: "When", value: formatTimestamp(e.timestamp) },
					{ label: "Who", value: whoLabel(e, names) },
					{ label: "Action", value: actionLabel(e) },
					...(e.collection ? [{ label: "Collection", value: e.collection }] : []),
					{ label: e.resourceType === "media" ? "File ID" : "Entry ID", value: e.resourceId },
				],
			},
			...(links.length > 0 ? [{ type: "actions", elements: links }] : []),
		],
	};
}

async function buildHistoryBlocks(ctx: PluginContext, state: HistoryState, canRollBack = false) {
	try {
		const { entries, nextCursor, total } = await loadPage(ctx, state);
		const open = state.entry ? entries.find((e) => e.id === state.entry) : undefined;
		const shownState = open ? state : { ...state, entry: undefined };

		const [names, kept] = await Promise.all([
			namesFor(entries, ctx),
			canRollBack && open ? keptRevisions([open], ctx) : new Set<string>(),
		]);

		const start = state.pages.length * state.size + 1;
		const end = start + entries.length - 1;
		const summary =
			entries.length === 0
				? undefined
				: total !== undefined
					? `${start}–${end} of ${total}`
					: `${start}–${end}`;

		return {
			blocks: [
				{ type: "header", text: "Audit History" },
				{
					type: "context",
					text: "Every change to this site's content and media, newest first. Select a change to see its details and its versions.",
				},
				{
					type: "table",
					block_id: "history-table",
					label: "Audit history",
					columns: [
						{ key: "change", label: "What happened", format: "text" },
						{
							key: "collection",
							label: "Collection",
							format: "text",
							width: "10rem",
							hideable: true,
						},
						{ key: "time", label: "When", format: "relative_time", width: "10rem" },
					],
					rows: entries.map((e) => ({
						id: e.id,
						change: changeSentence(e, names),
						collection: e.collection ?? "",
						time: e.timestamp,
					})),
					row_key: "id",
					row_action_id: "open-entry",
					...(open ? { selected_row: open.id } : {}),
					page_action_id: "load-page",
					pagination: {
						page_size: state.size,
						page_sizes: PAGE_SIZES,
						...(state.pages.length > 0
							? { first: "", previous: JSON.stringify(state.pages.slice(0, -1)) }
							: {}),
						...(nextCursor ? { next: JSON.stringify([...state.pages, nextCursor]) } : {}),
						...(summary ? { summary } : {}),
					},
					empty_text: "No changes yet. Saves, publishing, deletions and uploads show up here.",
				},
			],
			query: stateQuery(shownState),
			...(open ? { panel: entryPanel(open, names, kept, canRollBack) } : {}),
		};
	} catch (error) {
		ctx.log.error("Failed to fetch history", error);
		return { blocks: [{ type: "context", text: "Failed to load audit history" }] };
	}
}

async function buildRecentBlocks(ctx: PluginContext) {
	try {
		const result = await ctx.storage.entries!.query({
			orderBy: { timestamp: "desc" },
			limit: 5,
		});
		const entries = result.items
			.filter((item: { id: string; data: unknown }) => isAuditEntry(item.data))
			.map((item: { id: string; data: unknown }) => ({
				id: item.id,
				...(item.data as AuditEntry),
			}));

		if (entries.length === 0) {
			return { blocks: [{ type: "context", text: "No recent activity" }] };
		}
		const names = await namesFor(entries, ctx);

		return {
			blocks: [
				{
					type: "timeline",
					items: entries.map((e) => ({
						id: e.id,
						timestamp: e.timestamp,
						actor: { name: whoLabel(e, names) },
						text: changeSentence(e, names),
						...(e.collection ? { context: e.collection } : {}),
					})),
				},
			],
		};
	} catch (error) {
		ctx.log.error("Failed to fetch recent activity", error);
		return { blocks: [{ type: "context", text: "Failed to load activity" }] };
	}
}
