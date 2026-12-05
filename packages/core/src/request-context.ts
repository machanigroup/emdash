/**
 * EmDash Request Context
 *
 * Uses AsyncLocalStorage to provide request-scoped state to query functions
 * without requiring explicit parameter passing. The middleware wraps next()
 * in als.run(), making the context available to all code during rendering.
 *
 * Middleware always wraps each request in a context so per-request
 * metrics (db.*, cache.*) can be surfaced via Server-Timing. The cost is
 * one ALS frame per request — sub-microsecond, negligible compared to
 * any real work.
 *
 * The AsyncLocalStorage instance is stored on globalThis with a Symbol key
 * to guarantee a singleton even when bundlers duplicate this module across
 * code-split chunks. Without this, Rollup/Vite may inline the module into
 * multiple chunks (e.g. middleware and page components), each with its own
 * ALS instance — breaking request-scoped state propagation.
 */

import { AsyncLocalStorage } from "node:async_hooks";

import type { SessionCheck } from "./auth/user-sessions.js";
import type { QueryRecorder } from "./database/instrumentation.js";
import { createDeferredTaskTracker, type DeferredTaskTracker } from "./deferred-tasks.js";
import type { CustomAccess } from "./multisite/custom-access.js";
import type { ResourceAccess } from "./multisite/fga/enforce.js";
import type { SiteServices } from "./multisite/site-services.js";
import type { SiteSettings } from "./settings/types.js";

/**
 * Lightweight always-on counters surfaced in Server-Timing.
 *
 * Bumped by the Kysely log hook (db queries) and by `requestCached`
 * (cache hits/misses). Read by middleware after the response is
 * generated to emit `db.*` and `cache.*` Server-Timing fields.
 *
 * Offsets are milliseconds from `start` (the request's entry into
 * middleware), captured via `performance.now()`.
 */
export interface RequestMetrics {
	start: number;
	dbCount: number;
	dbTotalMs: number;
	dbFirstOffset: number | null;
	dbLastOffset: number | null;
	cacheHits: number;
	cacheMisses: number;
	/**
	 * Physical database round trips. Differs from `dbCount` (logical queries)
	 * when a backend batches: the DO SQL driver coalesces same-turn SELECTs into
	 * one RPC, so `rpcCount` can be far lower than `dbCount`. Bumped by the
	 * adapter, not the Kysely log hook.
	 */
	rpcCount: number;
}

export function createRequestMetrics(start: number): RequestMetrics {
	return {
		start,
		dbCount: 0,
		dbTotalMs: 0,
		dbFirstOffset: null,
		dbLastOffset: null,
		cacheHits: 0,
		cacheMisses: 0,
		rpcCount: 0,
	};
}

export interface EmDashRequestContext {
	/** Whether the current request is in visual editing mode */
	editMode: boolean;
	/**
	 * The response may be stored by Astro's route cache.
	 *
	 * Cache hits never execute the Worker. A request that reaches rendering is
	 * therefore a fill candidate and must not rebuild a purged response from an
	 * eventually-consistent object-cache snapshot.
	 */
	routeCacheFill?: boolean;
	/** Shares verified settings with components that render after cache headers are sent. @internal */
	siteSettings?: {
		snapshot?: { data: Partial<SiteSettings>; version: string };
		version?: string;
		live?: boolean;
		onRead: (version: string) => void;
	};
	/** Preview token info, if this is a preview request */
	preview?: {
		collection: string;
		id: string;
	};
	/**
	 * Entries carry `data-emdash-ref` annotations for the admin's click-to-edit preview. Set only
	 * on renders with a valid preview token when the site turns on `clickToEdit`.
	 */
	previewAnnotations?: boolean;
	/**
	 * A content release being previewed: the entries, by collection, whose
	 * drafts the request sees in place of their published versions.
	 */
	release?: {
		id: string;
		entries: Record<string, string[]>;
	};
	/** Current locale from Astro's i18n routing (when configured) */
	locale?: string;
	/**
	 * Per-request database override.
	 *
	 * Set by middleware when D1 read replica sessions are enabled.
	 * The runtime's `db` getter checks this first, falling back to
	 * the singleton instance. Also used by the DO preview pattern.
	 */
	db?: unknown;
	/**
	 * Indicates the per-request `db` points at an isolated database
	 * instance whose schema may diverge from the configured one
	 * (playground, DO preview sessions). When true, schema-derived caches
	 * (manifest, taxonomy defs, etc.) must not be reused across requests.
	 *
	 * Plain D1 Sessions API routing does NOT set this — sessions are just
	 * a routing hint over the same schema, so the module-scoped manifest
	 * cache remains valid.
	 */
	dbIsIsolated?: boolean;
	/**
	 * The site this request belongs to in a multi-site deployment. Unset for
	 * the default site, which keeps the isolate-wide caches of a single-site
	 * deployment; set, it gives the request that site's cache slots.
	 */
	siteId?: string;
	/** The organization of `siteId`, when the request runs as a multi-site site. */
	siteOrgId?: string;
	/**
	 * The content locales of `siteId` when the site uses fewer than the
	 * deployment configures. Unset when it uses all of them.
	 */
	siteLocales?: string[];
	/**
	 * The multi-site control-plane database for this request. Connection-backed
	 * adapters, such as Hyperdrive, must not reuse a connection opened by
	 * another request, so multi-site code reads the control plane from here.
	 */
	controlPlaneDb?: unknown;
	/**
	 * Rechecks a signed-in user's role on this site against the multi-site
	 * control plane, updating the site's copy of the account. Resolves the role
	 * to use, or null when the user has no access. Set only for site hostnames
	 * of a deployment that signs people in on a shared admin host.
	 */
	refreshSiteAccount?: (userId: string) => Promise<number | null>;
	/**
	 * The custom role permissions that `refreshSiteAccount` last found for a
	 * user in this request, or null when their role on the site is built in.
	 * Requests run with the role narrowed to what the custom role grants.
	 */
	customAccessFor?: (userId: string) => CustomAccess | null;
	/**
	 * Resource access (relationship tuples) for this site, when the deployment
	 * turns on `multiSite.resourceAccess`. Tuples can only add access to a
	 * request, never take it away.
	 */
	resourceAccess?: ResourceAccess;
	/**
	 * The control plane's people, access checks, admin host and fallback email
	 * provider for `siteId`. Set whenever a multi-site deployment runs a
	 * request as one of its sites.
	 */
	siteServices?: SiteServices;
	/**
	 * The shared admin host's check of the request's session. Admin-host
	 * sessions are recorded in the control plane, while the auth middleware
	 * runs as the selected site, so the admin host checks the session first and
	 * the auth middleware uses this result for `userId`.
	 */
	sessionCheck?: { userId: string; check: SessionCheck; secondFactorRequired: boolean };
	/**
	 * The OAuth access token of this request, already resolved in the
	 * multi-site control plane, where tokens approved on the shared admin host
	 * are stored. The site's database has no copy of it.
	 */
	controlPlaneGrant?: { userId: string; scopes: string[]; tokenId: string };
	/**
	 * The API or OAuth token this request authenticated with. Audit entries
	 * written during the request record it.
	 */
	actorToken?: { id: string; name: string | null };
	/**
	 * Query recorder attached by middleware when EMDASH_QUERY_LOG=1 is set.
	 * The Kysely `log` hook appends an event per query; middleware flushes
	 * to NDJSON after the response.
	 */
	queryRecorder?: QueryRecorder;
	/**
	 * Per-request metrics for Server-Timing. Always attached by middleware
	 * for requests that emit timing headers; bumped by the Kysely log hook
	 * and `requestCached`.
	 */
	metrics?: RequestMetrics;
	/** Deferred work that owns resources scoped to this request. */
	deferredTasks?: DeferredTaskTracker;
	/**
	 * Looks up the host's per-request lifetime extender on `locals`. Read when
	 * called, so a value a site's own middleware sets later is still found.
	 */
	hostWaitUntil?: () => ((promise: Promise<unknown>) => void) | undefined;
	/**
	 * Resolves a storage key to its public URL through the configured storage
	 * adapter, so code without `Astro.locals` (site settings) honors `publicUrl`.
	 * @internal
	 */
	publicMediaUrl?: (storageKey: string) => string;
}

const ALS_KEY = Symbol.for("emdash:request-context");

const storage: AsyncLocalStorage<EmDashRequestContext> =
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- globalThis singleton pattern
	((globalThis as Record<symbol, unknown>)[ALS_KEY] as
		| AsyncLocalStorage<EmDashRequestContext>
		| undefined) ??
	(() => {
		const als = new AsyncLocalStorage<EmDashRequestContext>();
		(globalThis as Record<symbol, unknown>)[ALS_KEY] = als;
		return als;
	})();

/**
 * Run a function within an EmDash request context.
 * Called by middleware to wrap next().
 */
export function runWithContext<T>(ctx: EmDashRequestContext, fn: () => T): T {
	return storage.run(ctx, fn);
}

/**
 * Runs `fn` in a new context with its own metrics and deferred-task tracker,
 * for work outside any request. Deferred work `fn` starts runs on without
 * holding up the result. Work that a request only queued must not run in that
 * request's context: its cached reads go stale and its tracker has settled.
 */
export function runInFreshRequestContext<T>(fn: () => Promise<T>): Promise<T> {
	const deferredTasks = createDeferredTaskTracker(() => {});
	const context: EmDashRequestContext = {
		editMode: false,
		metrics: createRequestMetrics(performance.now()),
		deferredTasks,
	};
	return runWithContext(context, async () => {
		try {
			return await fn();
		} finally {
			deferredTasks.settle();
		}
	});
}

/**
 * Runs `fn` with no request context, so timers and callbacks it starts don't
 * inherit the request that happened to start them.
 */
export function runOutsideRequestContext<T>(fn: () => T): T {
	return storage.exit(fn);
}

/**
 * Get the current request context.
 * Returns undefined if no context is set (logged-out fast path).
 */
export function getRequestContext(): EmDashRequestContext | undefined {
	return storage.getStore();
}
