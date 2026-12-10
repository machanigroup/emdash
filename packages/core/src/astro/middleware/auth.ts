/**
 * Auth middleware for admin routes
 *
 * Checks if the user is authenticated and has appropriate permissions.
 * Supports two auth modes:
 * - Passkey (default): Session-based auth with passkey login
 * - External providers: JWT-based auth (Cloudflare Access, etc.)
 *
 * This middleware runs AFTER the setup middleware - so if we get here,
 * we know setup is complete and users exist.
 */

import { clampScopes, toRoleLevel, type User, type RoleLevel } from "@emdash-cms/auth";
import { createKyselyAdapter } from "@emdash-cms/auth/adapters/kysely";
import { defineMiddleware } from "astro:middleware";
import { ulid } from "ulidx";
// Import auth provider via virtual module (statically bundled)
// This avoids dynamic import issues in Cloudflare Workers
import { authenticate as virtualAuthenticate } from "virtual:emdash/auth";
// @ts-ignore - virtual module
import { devServer } from "virtual:emdash/build";
// @ts-ignore - virtual module
import virtualConfig from "virtual:emdash/config";

import { checkPublicCsrf } from "../../api/csrf.js";
import { apiError } from "../../api/error.js";
import { getPublicOrigin, stripBasePath } from "../../api/public-url.js";
import { createFirstAdmin } from "../../api/setup-complete.js";

/** Cache headers for middleware error responses (matches API_CACHE_HEADERS in api/error.ts) */
const MW_CACHE_HEADERS = {
	"Cache-Control": "private, no-store",
} as const;
import {
	resolveApiToken,
	resolveOAuthToken,
	type ResolvedBearerToken,
} from "../../api/handlers/api-tokens.js";
import { hasScope, TRANSFER_SCOPES } from "../../auth/api-tokens.js";
import { deploymentTokenUsable, MULTISITE_ROUTE_SCOPES } from "../../auth/deployment-tokens.js";
import { getAuthMode, type ExternalAuthMode } from "../../auth/mode.js";
import { checkMemoryRateLimit, getClientIp, rateLimitResponse } from "../../auth/rate-limit.js";
import { startUserSession } from "../../auth/start-user-session.js";
import { getTrustedProxyHeaders } from "../../auth/trusted-proxy.js";
import type { AuthResult, ExternalAuthConfig } from "../../auth/types.js";
import {
	requestDetails,
	secondFactorApplies,
	sessionPolicy,
	verifySessionUser,
} from "../../auth/user-sessions.js";
import type { EmDashRuntime } from "../../emdash-runtime.js";
import { levelForCollection, levelForRequest } from "../../multisite/custom-access.js";
import {
	type GrantedAccess,
	grantedAccess,
	resourceForRequest,
	tupleLevelFor,
	widenLevel,
} from "../../multisite/fga/enforce.js";
import { getRegistryConfigInput } from "../../registry/config.js";
import { getRequestContext } from "../../request-context.js";
import type { EmDashConfig } from "../integration/runtime.js";
import { resolveSessionUser } from "../session-user.js";
import type { EmDashHandlers } from "../types.js";
import { buildEmDashCsp, getConfiguredStorageEndpoint } from "./csp.js";
import type { RequestSite, SiteRouter } from "./site.js";

declare global {
	namespace App {
		interface Locals {
			user?: User;
			/** Token scopes when authenticated via API token or OAuth token. Undefined for session auth. */
			tokenScopes?: string[];
			/** Id of the API or OAuth token the request authenticated with. Undefined for session auth. */
			tokenId?: string;
			/** Name of the API token the request authenticated with, for the audit log. */
			tokenName?: string;
			/**
			 * Set when the person's resource tuples raised this request's level
			 * above what their role gives, so routes can check the parts of the
			 * request the tuples don't cover.
			 */
			grantedAccess?: GrantedAccess;
			emdash?: EmDashHandlers;
			/** Per-session playground database, set by the `@emdash-cms/cloudflare` playground middleware. */
			__playgroundDb?: unknown;
			/**
			 * Set when the signed-in user must still confirm their sign-in with a
			 * passkey. Until then, the API refuses everything but signing in again.
			 */
			secondFactorRequired?: boolean;
			/** The multi-site control plane, set on the shared admin host's control-plane routes. */
			emdashMultiSite?: {
				router: SiteRouter;
				config: EmDashConfig;
				/**
				 * Runs `fn` with another site's runtime, on a connection opened for
				 * this request, so its hooks and plugins run as they do on that site.
				 */
				runOnSite?: <T>(
					site: RequestSite,
					fn: (runtime: EmDashRuntime) => Promise<T>,
				) => Promise<T>;
			};
		}
		interface SessionData {
			/** `sid` names the session's record in `_emdash_user_sessions`; sessions started before it existed have none. */
			user: { id: string; sid?: string };
			hasSeenWelcome: boolean;
			/** CSRF token for the OAuth consent form at /_emdash/oauth/authorize, and the user it was issued to. */
			oauthConsentCsrf: { token: string; userId: string };
		}
	}
}

// Role level constants (matching @emdash-cms/auth)
const ROLE_ADMIN = 50;
const MCP_ENDPOINT_PATH = "/_emdash/api/mcp";
const OAUTH_CONSENT_ROUTE = "/_emdash/oauth/authorize";
const COMMENT_SUBMISSION_PATH = /^\/_emdash\/api\/comments\/[^/]+\/[^/]+\/?$/;

function isUnsafeMethod(method: string): boolean {
	return method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
}

function csrfRejectedResponse(): Response {
	return apiError("CSRF_REJECTED", "Missing required header", 403);
}

function mcpUnauthorizedResponse(
	url: URL,
	config?: Parameters<typeof getPublicOrigin>[1],
): Response {
	const origin = getPublicOrigin(url, config);
	const response = apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	// Preserve the OAuth discovery header so MCP clients can find the auth server.
	response.headers.set(
		"WWW-Authenticate",
		`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
	);
	return response;
}

/**
 * API routes that skip auth — each handles its own access control.
 *
 * Prefix entries match any path starting with that prefix.
 * Entries in PUBLIC_API_EXACT match that path with or without a trailing slash.
 */
const PUBLIC_API_PREFIXES = [
	"/_emdash/api/setup",
	"/_emdash/api/auth/login",
	"/_emdash/api/auth/register",
	"/_emdash/api/auth/dev-bypass",
	"/_emdash/api/auth/signup/",
	"/_emdash/api/auth/magic-link/",
	"/_emdash/api/auth/oauth/",
	"/_emdash/api/auth/desktop/",
	"/_emdash/api/oauth/device/token",
	"/_emdash/api/oauth/device/code",
	"/_emdash/api/oauth/token",
	"/_emdash/api/oauth/register",
	"/_emdash/api/comments/",
	"/_emdash/api/media/file/",
	"/_emdash/api/multisite/group-media/file/",
	"/_emdash/.well-known/",
];

const PUBLIC_API_EXACT = new Set([
	// Invite creation requires auth; only the token-based acceptance flow is public.
	"/_emdash/api/auth/invite/accept",
	"/_emdash/api/auth/invite/register-options",
	"/_emdash/api/auth/invite/complete",
	"/_emdash/api/auth/passkey/options",
	"/_emdash/api/auth/passkey/verify",
	"/_emdash/api/auth/mode",
	"/_emdash/api/health",
	"/_emdash/api/site/domain-proof",
	"/_emdash/api/oauth/token",
	"/_emdash/api/snapshot",
	"/_emdash/api/visual-editing/toolbar-labels",
	// Public site search — read-only. Unauthenticated callers only see
	// published content: /search forces status='published' without the
	// content:read_drafts permission and /suggest hardcodes it. Admin endpoints
	// (/enable, /rebuild, /stats) remain private because they're not in this set.
	"/_emdash/api/search",
	"/_emdash/api/search/suggest",
]);

const DEV_PUBLIC_API_EXACT = new Set(["/_emdash/api/typegen", "/_emdash/api/dev/scheduled-tasks"]);

// Build merged public routes at module load from auth provider descriptors.
// Routes ending with "/" are treated as prefixes; all others are exact matches.
const { exact: _providerExactRoutes, prefixes: _providerPrefixRoutes } = (() => {
	const exact = new Set<string>();
	const prefixes: string[] = [];
	if (!virtualConfig?.authProviders) return { exact, prefixes };
	for (const route of virtualConfig.authProviders.flatMap((p) => p.publicRoutes ?? [])) {
		if (route.endsWith("/")) {
			prefixes.push(route);
		} else {
			exact.add(route);
		}
	}
	return { exact, prefixes };
})();

/**
 * OAuth protocol endpoints that are CSRF-exempt by design.
 *
 * These are RFC-defined endpoints (RFC 6749 §3.2, RFC 7591 §3, RFC 8628 §3.1/§3.4)
 * specified to be called cross-origin by external clients (MCP clients, CLIs,
 * native apps). They authenticate each request on its own merits:
 *
 * - /oauth/token: requires PKCE code_verifier, device_code, or refresh_token
 * - /oauth/register: RFC 7591 dynamic client registration — anonymous by design
 * - /oauth/device/code: RFC 8628 device flow initiation — anonymous by design
 * - /oauth/device/token: requires device_code the client already holds
 *
 * None of these rely on ambient cookie credentials, so browser-based CSRF
 * attacks have nothing to exploit. The endpoints themselves advertise
 * `Access-Control-Allow-Origin: *`. Note: /oauth/device/authorize (the user
 * consent step) is NOT in this list — it is session-authenticated.
 */
const CSRF_EXEMPT_PUBLIC_ROUTES = new Set([
	"/_emdash/api/oauth/token",
	"/_emdash/api/oauth/register",
	"/_emdash/api/oauth/device/code",
	"/_emdash/api/oauth/device/token",
]);

/** Requests per minute one client address may make to the public API, per worker instance. */
const PUBLIC_API_RATE_LIMIT = 300;

/**
 * Public API routes under the per-address memory limit. Sign-in, OAuth, and
 * setup routes have their own database-backed limits, and media files are
 * page assets.
 */
function isMemoryRateLimitedRoute(pathname: string): boolean {
	return (
		pathname.startsWith("/_emdash/api/") &&
		!pathname.startsWith("/_emdash/api/media/file/") &&
		!pathname.startsWith("/_emdash/api/auth/") &&
		!pathname.startsWith("/_emdash/api/oauth/") &&
		!pathname.startsWith("/_emdash/api/setup")
	);
}

function stripTrailingSlash(pathname: string): string {
	return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

function isPublicEmDashRoute(pathname: string): boolean {
	const exactPathname = stripTrailingSlash(pathname);
	if (PUBLIC_API_EXACT.has(exactPathname)) return true;
	if (PUBLIC_API_PREFIXES.some((p) => pathname.startsWith(p))) return true;
	if (_providerExactRoutes.has(exactPathname)) return true;
	if (_providerPrefixRoutes.some((p) => pathname.startsWith(p))) return true;
	if (import.meta.env.DEV && devServer && DEV_PUBLIC_API_EXACT.has(exactPathname)) return true;
	return false;
}

/**
 * Sign-in routes for the built-in OAuth providers and for auth provider
 * plugins. They create users and sessions without the external provider.
 */
function isAlternativeSignInRoute(pathname: string): boolean {
	if (pathname.startsWith("/_emdash/api/auth/oauth/")) return true;
	if (pathname.startsWith("/_emdash/api/auth/desktop/")) return true;
	if (_providerExactRoutes.has(stripTrailingSlash(pathname))) return true;
	return _providerPrefixRoutes.some((p) => pathname.startsWith(p));
}

function isCsrfExemptPublicRoute(pathname: string): boolean {
	return CSRF_EXEMPT_PUBLIC_ROUTES.has(stripTrailingSlash(pathname));
}

export const onRequest = defineMiddleware(async (context, routeNext) => {
	const { url } = context;
	const next: typeof routeNext = async (...args) =>
		(await narrowRequestRole(context)) ?? routeNext(...args);
	const pathname = stripBasePath(url.pathname);

	// Only check auth on admin routes and API routes
	const isAdminRoute = pathname.startsWith("/_emdash/admin");
	const isSetupRoute = pathname.startsWith("/_emdash/admin/setup");
	const isApiRoute = pathname.startsWith("/_emdash/api");
	const isPublicApiRoute = isPublicEmDashRoute(pathname);

	const isPublicRoute = !isAdminRoute && !isApiRoute;

	if (
		isAlternativeSignInRoute(pathname) &&
		!(import.meta.env.DEV && devServer) &&
		getAuthMode(context.locals.emdash?.config).type === "external"
	) {
		return apiError("NOT_SUPPORTED", "Users sign in through an external provider", 400);
	}

	// Public API routes skip auth but still need CSRF protection on state-changing methods.
	// We check Origin header against the request host (same approach as Astro's checkOrigin).
	// This prevents cross-origin form submissions and fetch requests from malicious sites.
	if (isPublicApiRoute) {
		if (isMemoryRateLimitedRoute(url.pathname)) {
			const ip = getClientIp(
				context.request,
				getTrustedProxyHeaders(context.locals.emdash?.config),
			);
			if (!checkMemoryRateLimit(ip, "public-api", PUBLIC_API_RATE_LIMIT, 60).allowed) {
				return rateLimitResponse(60);
			}
		}
		const method = context.request.method.toUpperCase();
		if (
			isUnsafeMethod(method) &&
			!isCsrfExemptPublicRoute(pathname) // OAuth protocol endpoints — cross-origin by design
		) {
			const publicOrigin = getPublicOrigin(url, context.locals.emdash?.config);
			const csrfError = checkPublicCsrf(context.request, url, publicOrigin);
			if (csrfError) return csrfError;
		}
		if (method === "POST" && COMMENT_SUBMISSION_PATH.test(pathname)) {
			return handlePublicRouteAuth(context, next);
		}
		// Search filters drafts by permission, so resolve the session user when
		// one exists; anonymous callers skip the user DB lookup. Bearer tokens
		// are not resolved on public routes; token callers continue to receive
		// published results only.
		if (stripTrailingSlash(pathname) === "/_emdash/api/search") {
			return handlePublicRouteAuth(context, next);
		}
		return next();
	}

	// Plugin routes: soft auth (resolve user if credentials present, but never block).
	// The catch-all handler decides per-route whether auth is required (public vs private).
	// Public plugin routes that accept POST are vulnerable to cross-origin form submissions,
	// so we apply the same Origin-based CSRF check as other public routes.
	const isPluginRoute = pathname.startsWith("/_emdash/api/plugins/");
	if (isPluginRoute) {
		const method = context.request.method.toUpperCase();
		if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
			const publicOrigin = getPublicOrigin(url, context.locals.emdash?.config);
			const csrfError = checkPublicCsrf(context.request, url, publicOrigin);
			if (csrfError) return csrfError;
		}
		return handlePluginRouteAuth(context, next);
	}

	// Setup routes: skip auth but still enforce CSRF on state-changing methods
	if (isSetupRoute) {
		const method = context.request.method.toUpperCase();
		if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
			const csrfHeader = context.request.headers.get("X-EmDash-Request");
			if (csrfHeader !== "1") {
				return apiError("CSRF_REJECTED", "Missing required header", 403);
			}
		}
		const response = await next();
		if (!(import.meta.env.DEV && devServer)) {
			response.headers.set(
				"Content-Security-Policy",
				buildEmDashCsp(
					getRegistryConfigInput(context.locals.emdash?.config.registry),
					getConfiguredStorageEndpoint(
						context.locals.emdash?.config.storage,
						context.locals.emdash?.storage,
					),
				),
			);
		}
		return response;
	}

	// The consent page issues credentials, so with an external provider it gets
	// the same provider check as the admin, not the session lookup public pages use.
	const isOAuthConsent =
		context.routePattern === OAUTH_CONSENT_ROUTE ||
		stripTrailingSlash(pathname) === OAUTH_CONSENT_ROUTE;
	const emdash = context.locals.emdash;
	if (isOAuthConsent && !(import.meta.env.DEV && devServer) && emdash?.db) {
		const authMode = getAuthMode(emdash.config);
		if (authMode.type === "external") {
			return handleExternalAuth(context, next, emdash, authMode, false);
		}
	}

	// For public routes: soft auth check (set locals.user if session exists, but never block)
	if (isPublicRoute) {
		return handlePublicRouteAuth(context, next);
	}

	// --- Everything below is /_emdash (admin + API) ---

	// Try Bearer token auth first (API tokens and OAuth tokens).
	// If successful, skip CSRF (tokens aren't ambient credentials like cookies).
	const bearerResult = await handleBearerAuth(context);

	if (bearerResult === "invalid") {
		const response = apiError("INVALID_TOKEN", "Invalid or expired token", 401);
		// Add WWW-Authenticate header on MCP endpoint 401s to trigger OAuth discovery
		if (pathname === "/_emdash/api/mcp") {
			const origin = getPublicOrigin(url, context.locals.emdash?.config);
			response.headers.set(
				"WWW-Authenticate",
				`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
			);
		}
		return response;
	}

	const isTokenAuth = bearerResult === "authenticated";

	// MCP discovery/tooling is bearer-only. Session/external auth should never
	// be consulted for this endpoint, and unauthenticated requests must return
	// the OAuth discovery-style 401 response.
	const method = context.request.method.toUpperCase();
	const isMcpEndpoint = pathname === MCP_ENDPOINT_PATH;
	if (isMcpEndpoint && !isTokenAuth) {
		return mcpUnauthorizedResponse(url, context.locals.emdash?.config);
	}

	// CSRF protection: require X-EmDash-Request header on state-changing requests.
	// Skip for token-authenticated requests (tokens aren't ambient credentials).
	// Browsers block cross-origin custom headers, so this prevents CSRF without tokens.
	// OAuth authorize consent is exempt: it's a standard HTML form POST that can't
	// include custom headers. The route checks the form's Origin header instead.
	if (
		isApiRoute &&
		!isTokenAuth &&
		!isOAuthConsent &&
		isUnsafeMethod(method) &&
		!isPublicApiRoute
	) {
		const csrfHeader = context.request.headers.get("X-EmDash-Request");
		if (csrfHeader !== "1") {
			return csrfRejectedResponse();
		}
	}

	// If already authenticated via Bearer token, enforce scope then skip session/external auth
	if (isTokenAuth) {
		// Enforce API token scopes based on URL pattern + HTTP method
		const scopeError = enforceTokenScope(pathname, method, context.locals.tokenScopes);
		if (scopeError) return scopeError;

		const response = await next();
		if (!(import.meta.env.DEV && devServer)) {
			response.headers.set(
				"Content-Security-Policy",
				buildEmDashCsp(
					getRegistryConfigInput(context.locals.emdash?.config.registry),
					getConfiguredStorageEndpoint(
						context.locals.emdash?.config.storage,
						context.locals.emdash?.storage,
					),
				),
			);
		}
		return response;
	}

	const response = await handleEmDashAuth(context, next);

	// Set strict CSP on all /_emdash responses, except under `astro dev`
	if (!(import.meta.env.DEV && devServer)) {
		response.headers.set(
			"Content-Security-Policy",
			buildEmDashCsp(
				getRegistryConfigInput(context.locals.emdash?.config.registry),
				getConfiguredStorageEndpoint(
					context.locals.emdash?.config.storage,
					context.locals.emdash?.storage,
				),
			),
		);
	}

	return response;
});

/**
 * Sets the request's user to the level this request runs with on the site.
 * A custom role narrows it to what the role grants, such as Editor for
 * publishing in a collection the role may publish in. Resource access then
 * widens it when the person's tuples allow the request on its entry or
 * collection. Returns a 403 response when neither allows the request, such
 * as opening a collection a custom role has no grant on.
 */
async function narrowRequestRole(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
): Promise<Response | null> {
	const user = context.locals.user;
	if (!user) return null;
	const requestContext = getRequestContext();
	const custom = requestContext?.customAccessFor?.(user.id);
	const resourceAccess = requestContext?.resourceAccess;
	if (!custom && !resourceAccess) return null;
	const pathname = stripBasePath(context.url.pathname);
	const { method } = context.request;
	const roleLevel = custom ? levelForRequest(custom, pathname, method) : user.role;
	const tupleLevel = await tupleLevelFor(resourceAccess, user.id, roleLevel, (siteId) =>
		resourceForRequest(siteId, pathname, method),
	);
	const role = widenLevel(roleLevel, tupleLevel);
	if (role === null) return apiError("FORBIDDEN", "Your role doesn't allow this", 403);
	if (role !== user.role) context.locals.user = { ...user, role };
	if (resourceAccess && tupleLevel !== null && role !== roleLevel) {
		context.locals.grantedAccess = grantedAccess(resourceAccess, user.id, (collection, request) =>
			custom ? levelForCollection(custom, collection, request) : user.role,
		);
	}
	return null;
}

/**
 * Auth handling for /_emdash routes. Returns a Response from either
 * an auth error/redirect or the downstream route handler.
 */
async function handleEmDashAuth(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	next: Parameters<Parameters<typeof defineMiddleware>[0]>[1],
): Promise<Response> {
	const { url, locals } = context;
	const { emdash } = locals;
	const pathname = stripBasePath(url.pathname);

	// Pages an anonymous visitor must be able to reach: login itself, and the
	// two token-bearing pages that emails link to.
	const isPublicAdminRoute =
		pathname.startsWith("/_emdash/admin/login") ||
		pathname.startsWith("/_emdash/admin/signup") ||
		pathname.startsWith("/_emdash/admin/invite/accept");
	const isApiRoute = pathname.startsWith("/_emdash/api");

	if (!emdash?.db) {
		// No database - let the admin handle this error
		return next();
	}

	// Determine auth mode from config
	const authMode = getAuthMode(emdash.config);

	if (authMode.type === "external") {
		// Under `astro dev`, fall back to passkey auth since external JWT won't be present
		if (import.meta.env.DEV && devServer) {
			if (isPublicAdminRoute) {
				return next();
			}

			return handlePasskeyAuth(context, next, emdash, isApiRoute);
		}

		// External auth provider (Cloudflare Access, etc.)
		return handleExternalAuth(context, next, emdash, authMode, isApiRoute);
	}

	// Passkey authentication (default)
	if (isPublicAdminRoute) {
		return next();
	}

	return handlePasskeyAuth(context, next, emdash, isApiRoute);
}

/**
 * Plugin-route auth. Resolves the user in three steps, stopping at the first that
 * applies:
 *
 * 1. Bearer token (all modes). A valid token authenticates; an invalid/expired one
 *    returns 401 (we never silently downgrade a bad token to anonymous).
 * 2. External provider — only for a *private* route in production external-auth
 *    mode. Here `handleExternalAuth` is the sole authority: the provider (e.g.
 *    Cloudflare Access) is re-verified on every request, so it hard-blocks with
 *    401 on failure. It does persist an EmDash session (so public pages can
 *    identify the user), but on these routes that session is deliberately NOT
 *    consulted as a fallback — the provider check is authoritative every time.
 * 3. Session — everything else (non-external mode, DEV, and all public routes).
 *    This is soft: it sets `locals.user` if a session exists but never blocks.
 *
 * Public routes are always allowed through. The catch-all handler still enforces
 * the `plugins:manage` permission and CSRF for private invocations.
 */
async function handlePluginRouteAuth(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	next: Parameters<Parameters<typeof defineMiddleware>[0]>[1],
): Promise<Response> {
	const { locals, url } = context;
	const { emdash } = locals;
	const pathname = stripBasePath(url.pathname);

	try {
		// Try Bearer token auth first (API tokens and OAuth tokens)
		const bearerResult = await handleBearerAuth(context);
		if (bearerResult === "authenticated") {
			// User and tokenScopes are set on locals by handleBearerAuth
			return next();
		}
		if (bearerResult === "invalid") {
			// A token was presented but is invalid/expired — return 401 so the
			// caller knows their token is bad (don't silently downgrade to no-auth).
			return apiError("INVALID_TOKEN", "Invalid or expired token", 401);
		}
		// "none" — no token presented, try external/session auth below.
	} catch (error) {
		console.error("Plugin route bearer auth error:", error);
	}

	const authMode = getAuthMode(emdash?.config);
	if (
		emdash &&
		authMode.type === "external" &&
		!(import.meta.env.DEV && devServer) &&
		!isPublicPluginApiRoute(pathname, emdash)
	) {
		return handleExternalAuth(context, next, emdash, authMode, true);
	}

	try {
		// Try session auth (sets locals.user if session exists)
		const { session } = context;
		const sessionUser = await resolveSessionUser(session);
		if (sessionUser?.id && emdash?.db) {
			const user = await loadRequestUser(emdash.db, sessionUser.id);
			if (user && !user.disabled) {
				const state = await checkRequestSession(context, emdash, sessionUser, user);
				if (state === "active") locals.user = user;
			}
		}
	} catch (error) {
		// Log but don't block — public routes should still work without session
		console.error("Plugin route session auth error:", error);
	}

	return next();
}

function isPublicPluginApiRoute(pathname: string, emdash: EmDashHandlers | undefined): boolean {
	const prefix = "/_emdash/api/plugins/";
	const route = pathname.slice(prefix.length);
	const slashIndex = route.indexOf("/");
	if (slashIndex <= 0 || !emdash?.getPluginRouteMeta) return false;

	return (
		emdash.getPluginRouteMeta(route.slice(0, slashIndex), route.slice(slashIndex))?.public === true
	);
}

/**
 * Checks the request's session record. "ended" destroys the session: it was
 * revoked, expired, or idle too long. "second-factor" means the user signed in
 * without a passkey and `sessions.secondFactor` asks them for one.
 */
async function checkRequestSession(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	emdash: EmDashHandlers,
	sessionUser: { id: string; sid?: string },
	user: User,
	options: { adopt?: boolean } = {},
): Promise<"active" | "ended" | "second-factor"> {
	const preset = getRequestContext()?.sessionCheck;
	let ended: boolean;
	let pending: boolean;
	if (preset && preset.userId === sessionUser.id) {
		ended = preset.check.status === "invalid";
		pending =
			preset.check.status === "valid" && !preset.check.secondFactor && preset.secondFactorRequired;
	} else {
		const policy = sessionPolicy(emdash.config);
		const check = await verifySessionUser(emdash.db, context.session, sessionUser, {
			policy,
			details: requestDetails(context.request, emdash.config),
			adopt: options.adopt,
		});
		ended = check.status === "invalid";
		pending =
			check.status === "valid" &&
			!check.secondFactor &&
			secondFactorApplies(policy, user.role >= ROLE_ADMIN);
	}
	if (ended) {
		context.session?.destroy();
		return "ended";
	}
	return pending ? "second-factor" : "active";
}

const BEFORE_SECOND_FACTOR = new Set([
	"GET /_emdash/api/auth/me",
	"GET /_emdash/api/manifest",
	"GET /_emdash/api/auth/passkey",
	"POST /_emdash/api/auth/logout",
]);
const PASSKEY_ENROLL_PATHS = new Set([
	"/_emdash/api/auth/passkey/register/options",
	"/_emdash/api/auth/passkey/register/verify",
]);

/**
 * API requests a user may make before confirming their sign-in with a
 * passkey: reading who they are, signing out, and, only while they have no
 * passkey at all, adding their first one. An account that already has a
 * passkey can't gain another from a session that hasn't used one.
 */
async function allowedBeforeSecondFactor(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	emdash: EmDashHandlers,
	userId: string,
): Promise<boolean> {
	const path = stripTrailingSlash(context.url.pathname);
	const method = context.request.method.toUpperCase();
	if (BEFORE_SECOND_FACTOR.has(`${method} ${path}`)) return true;
	if (method !== "POST" || !PASSKEY_ENROLL_PATHS.has(path)) return false;
	return (await createKyselyAdapter(emdash.db).countCredentialsByUserId(userId)) === 0;
}

/**
 * Loads the request's user from the site database. On a multi-site hostname
 * whose accounts come from a shared admin host, the role is rechecked against
 * the control plane first, and a user who lost access is treated as disabled.
 */
async function loadRequestUser(db: EmDashHandlers["db"], userId: string): Promise<User | null> {
	const user = await createKyselyAdapter(db).getUserById(userId);
	const refresh = getRequestContext()?.refreshSiteAccount;
	if (!user || !refresh) return user;
	const role = await refresh(user.id);
	return role === null ? { ...user, disabled: true } : { ...user, role: toRoleLevel(role) };
}

/**
 * Soft auth check for public routes with edit mode cookie.
 * Checks the session and sets locals.user if valid, but never blocks the request.
 */
async function handlePublicRouteAuth(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	next: Parameters<Parameters<typeof defineMiddleware>[0]>[1],
): Promise<Response> {
	if (
		context.isPrerendered ||
		context.cookies.get(virtualConfig?.sessionCookieName ?? "astro-session") === undefined
	)
		return next();

	const { locals, session } = context;
	const { emdash } = locals;

	try {
		const sessionUser = await resolveSessionUser(session);
		if (sessionUser?.id && emdash?.db) {
			const user = await loadRequestUser(emdash.db, sessionUser.id);
			if (user && !user.disabled) {
				const state = await checkRequestSession(context, emdash, sessionUser, user);
				if (state === "active") locals.user = user;
			}
		}
	} catch {
		// Silently continue — public page should render normally
	}

	return next();
}

/**
 * Handle external auth provider authentication (Cloudflare Access, etc.)
 */
async function handleExternalAuth(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	next: Parameters<Parameters<typeof defineMiddleware>[0]>[1],
	emdash: EmDashHandlers,
	authMode: ExternalAuthMode,
	_isApiRoute: boolean,
): Promise<Response> {
	const { locals, request } = context;

	let authResult: AuthResult;
	try {
		// Use the authenticate function from the virtual module
		// (statically imported at build time to work with Cloudflare Workers)
		if (typeof virtualAuthenticate !== "function") {
			throw new Error(
				`Auth provider ${authMode.entrypoint} does not export an authenticate function`,
			);
		}

		authResult = await virtualAuthenticate(request, authMode.config);
	} catch (error) {
		console.error("[external-auth] Auth error:", error);

		return new Response("Authentication failed", {
			status: 401,
			headers: { "Content-Type": "text/plain", ...MW_CACHE_HEADERS },
		});
	}

	// Identity is verified; failures below are server-side.
	try {
		// Get external auth config for auto-provision settings
		// eslint-disable-next-line typescript/no-unsafe-type-assertion -- narrowing AuthModeConfig to ExternalAuthConfig after provider check
		const externalConfig = authMode.config as ExternalAuthConfig;

		// Find or create user
		const adapter = createKyselyAdapter(emdash.db);
		let user = await adapter.getUserByEmail(authResult.email);

		if (!user) {
			// User doesn't exist
			if (externalConfig.autoProvision === false) {
				return new Response("User not authorized", {
					status: 403,
					headers: { "Content-Type": "text/plain", ...MW_CACHE_HEADERS },
				});
			}

			// The first user becomes admin; the conditional insert makes sure
			// only one of several concurrent first sign-ins gets that role.
			const firstAdmin = await createFirstAdmin(emdash.db, {
				email: authResult.email,
				name: authResult.name,
				emailVerified: true,
			});
			const isFirstUser = firstAdmin !== null;
			const role = isFirstUser ? ROLE_ADMIN : toRoleLevel(authResult.role);

			if (!isFirstUser) {
				const now = new Date().toISOString();
				await emdash.db
					.insertInto("users")
					.values({
						id: ulid(),
						email: authResult.email.toLowerCase(),
						name: authResult.name,
						role,
						email_verified: 1,
						created_at: now,
						updated_at: now,
					})
					.execute();
			}

			user = await adapter.getUserByEmail(authResult.email);

			console.log(
				`[external-auth] Provisioned user: ${authResult.email} (role: ${role}, first: ${isFirstUser})`,
			);
		} else {
			// User exists - check if we need to sync anything
			const updates: Record<string, unknown> = {};
			let newName: string | undefined;
			let newRole: RoleLevel | undefined;

			if (externalConfig.syncName !== false && authResult.name && user.name !== authResult.name) {
				newName = authResult.name;
				updates.name = newName;
			}

			// Sync role if enabled
			if (externalConfig.syncRoles && user.role !== authResult.role) {
				newRole = toRoleLevel(authResult.role);
				updates.role = newRole;
			}

			if (Object.keys(updates).length > 0) {
				updates.updated_at = new Date().toISOString();
				await emdash.db.updateTable("users").set(updates).where("id", "=", user.id).execute();

				user = {
					...user,
					...(newName ? { name: newName } : {}),
					...(newRole ? { role: newRole } : {}),
				};

				console.log(
					`[external-auth] Updated user ${authResult.email}:`,
					Object.keys(updates).filter((k) => k !== "updated_at"),
				);
			}
		}

		if (!user) {
			// This shouldn't happen, but handle it gracefully
			return new Response("Failed to provision user", {
				status: 500,
				headers: { "Content-Type": "text/plain", ...MW_CACHE_HEADERS },
			});
		}

		// Check if user is disabled locally
		if (user.disabled) {
			return new Response("Account disabled", {
				status: 403,
				headers: { "Content-Type": "text/plain", ...MW_CACHE_HEADERS },
			});
		}

		// Set user in locals
		locals.user = user;

		// Persist to session so public pages can identify the user
		// (external auth headers are only verified on /_emdash routes).
		// Astro marks the session dirty on every set(), and a dirty session is
		// written to the store at the end of the request. Skip the set when the
		// stored id already matches, or each request costs a session-store write
		// (a KV put on Cloudflare, which also rate-limits writes to one key).
		const { session } = context;
		if (session) {
			const sessionUser = await resolveSessionUser(session);
			if (sessionUser?.id !== user.id) {
				await startUserSession(emdash.db, session, user.id, {
					method: "external",
					request,
					config: emdash.config,
				});
			}
		}
	} catch (error) {
		console.error("[external-auth] User lookup error:", error);

		return new Response("Service temporarily unavailable", {
			status: 503,
			headers: { "Content-Type": "text/plain", "Retry-After": "60", ...MW_CACHE_HEADERS },
		});
	}

	return next();
}

/**
 * Try to authenticate via Bearer token (API token or OAuth token).
 *
 * Returns:
 * - "authenticated" if token is valid and user is resolved
 * - "invalid" if a token was provided but is invalid/expired
 * - "none" if no Bearer token was provided
 */
async function handleBearerAuth(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
): Promise<"authenticated" | "invalid" | "none"> {
	const authHeader = context.request.headers.get("Authorization");
	if (!authHeader?.startsWith("Bearer ")) return "none";

	const token = authHeader.slice(7);
	if (!token) return "none";

	const { locals } = context;
	const { emdash } = locals;
	if (!emdash?.db) return "none";

	// Resolve token based on prefix
	let resolved: ResolvedBearerToken | null = null;
	const controlPlaneGrant = getRequestContext()?.controlPlaneGrant;

	if (token.startsWith("ec_pat_")) {
		resolved = await resolveApiToken(emdash.db, token);
	} else if (token.startsWith("ec_oat_")) {
		resolved = controlPlaneGrant ?? (await resolveOAuthToken(emdash.db, token));
	} else {
		// Unknown token format
		return "invalid";
	}

	if (!resolved) return "invalid";

	const user = await loadRequestUser(emdash.db, resolved.userId);

	if (!user || user.disabled) return "invalid";
	if (
		token.startsWith("ec_pat_") &&
		!deploymentTokenUsable(resolved.scopes, user, resolved.expiresAt)
	) {
		return "invalid";
	}

	// Set user and scopes on locals
	locals.user = user;
	// A token approved on a multi-site admin host never grants more than the
	// person's current role on the site it acts on.
	locals.tokenScopes =
		controlPlaneGrant && token.startsWith("ec_oat_")
			? clampScopes(resolved.scopes, user.role)
			: resolved.scopes;
	locals.tokenId = resolved.tokenId;
	if (resolved.name) locals.tokenName = resolved.name;
	const requestContext = getRequestContext();
	if (requestContext) {
		requestContext.actorToken = { id: resolved.tokenId, name: resolved.name ?? null };
	}

	return "authenticated";
}

/**
 * Handle passkey (session-based) authentication
 */
async function handlePasskeyAuth(
	context: Parameters<Parameters<typeof defineMiddleware>[0]>[0],
	next: Parameters<Parameters<typeof defineMiddleware>[0]>[1],
	emdash: EmDashHandlers,
	isApiRoute: boolean,
): Promise<Response> {
	const { url, locals, session } = context;

	try {
		// Check session for user (session.get returns a Promise)
		const sessionUser = await resolveSessionUser(session);

		if (!sessionUser?.id) {
			if (isApiRoute) {
				return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
			}
			const loginUrl = new URL("/_emdash/admin/login", getPublicOrigin(url, emdash?.config));
			// Keep the query string: a token-bearing link that lands here must
			// still carry its token after login.
			loginUrl.searchParams.set("redirect", url.pathname + url.search);
			return context.redirect(loginUrl.toString());
		}

		const user = await loadRequestUser(emdash.db, sessionUser.id);

		if (!user) {
			// User no longer exists - clear session
			session?.destroy();
			if (isApiRoute) {
				return apiError("NOT_FOUND", "User not found", 401);
			}
			const loginUrl = new URL("/_emdash/admin/login", getPublicOrigin(url, emdash?.config));
			return context.redirect(loginUrl.toString());
		}

		// Check if user is disabled
		if (user.disabled) {
			session?.destroy();
			if (isApiRoute) {
				return apiError("ACCOUNT_DISABLED", "Account disabled", 403);
			}
			const loginUrl = new URL("/_emdash/admin/login", getPublicOrigin(url, emdash?.config));
			loginUrl.searchParams.set("error", "account_disabled");
			return context.redirect(loginUrl.toString());
		}

		const state = await checkRequestSession(context, emdash, sessionUser, user, { adopt: true });
		if (state === "ended") {
			if (isApiRoute) {
				return apiError("SESSION_ENDED", "Your session has ended. Sign in again.", 401);
			}
			const loginUrl = new URL("/_emdash/admin/login", getPublicOrigin(url, emdash?.config));
			loginUrl.searchParams.set("redirect", url.pathname + url.search);
			return context.redirect(loginUrl.toString());
		}
		if (state === "second-factor") {
			locals.secondFactorRequired = true;
			if (isApiRoute && !(await allowedBeforeSecondFactor(context, emdash, user.id))) {
				return apiError(
					"SECOND_FACTOR_REQUIRED",
					"Confirm your sign-in with a passkey to continue",
					403,
				);
			}
		}

		// Set user in locals for use by routes
		locals.user = user;
	} catch (error) {
		console.error("Auth middleware error:", error);
		// On error, redirect to login
		return context.redirect("/_emdash/admin/login");
	}

	return next();
}

// =============================================================================
// Token scope enforcement
// =============================================================================

/**
 * Scope rules: ordered list of (pathPrefix, method, requiredScope) tuples.
 * First matching rule wins. Methods: "*" = any, "WRITE" = POST/PUT/PATCH/DELETE.
 * A list of scopes is satisfied by holding any one of them.
 *
 * Routes not matched by any rule default to "admin" scope (fail-closed).
 */
const SCOPE_RULES: Array<[prefix: string, method: string, scope: string | readonly string[]]> = [
	// Content routes
	["/_emdash/api/content", "GET", "content:read"],
	["/_emdash/api/content", "WRITE", "content:write"],

	// Media routes (excluding /file/ which is public)
	["/_emdash/api/media/file", "*", "media:read"], // public anyway, but scope if token-authed
	["/_emdash/api/media", "GET", "media:read"],
	["/_emdash/api/media", "WRITE", "media:write"],

	// Schema routes
	["/_emdash/api/schema", "GET", "schema:read"],
	["/_emdash/api/schema", "WRITE", "schema:write"],

	// Taxonomy, menu, section, widget, revision — all content domain
	// GET uses content:read (implicit from taxonomies:read / menus:read via role).
	// WRITE uses the granular scope so tokens with only taxonomies:manage or
	// menus:manage are not rejected. content:write implicitly grants these via
	// IMPLICIT_SCOPE_GRANTS in @emdash-cms/auth.
	["/_emdash/api/taxonomies", "GET", "content:read"],
	["/_emdash/api/taxonomies/bulk-tag", "WRITE", "content:write"],
	["/_emdash/api/taxonomies", "WRITE", "taxonomies:manage"],
	["/_emdash/api/menus", "GET", "content:read"],
	["/_emdash/api/menus", "WRITE", "menus:manage"],
	["/_emdash/api/sections", "GET", "content:read"],
	["/_emdash/api/sections", "WRITE", "content:write"],
	["/_emdash/api/widget-areas", "GET", "content:read"],
	["/_emdash/api/widget-areas", "WRITE", "content:write"],
	["/_emdash/api/revisions", "GET", "content:read"],
	["/_emdash/api/revisions", "WRITE", "content:write"],

	// Search
	["/_emdash/api/search", "GET", "content:read"],
	["/_emdash/api/search", "WRITE", "admin"],

	// Site transfer — must precede the generic /admin rule so a token holding
	// only a transfer scope reaches the route, which requires its specific one.
	["/_emdash/api/admin/transfer", "*", TRANSFER_SCOPES],

	// Import, admin, plugins — all require admin scope
	["/_emdash/api/import", "*", "admin"],
	["/_emdash/api/admin", "*", "admin"],
	["/_emdash/api/plugins", "*", "admin"],

	// Redirects. The 404 log holds visitor IP addresses, so it must precede the
	// generic redirects rules and reading it takes settings:read.
	["/_emdash/api/redirects/404s", "GET", "settings:read"],
	["/_emdash/api/redirects/404s", "WRITE", "settings:manage"],
	["/_emdash/api/redirects", "GET", "content:read"],
	["/_emdash/api/redirects", "WRITE", "settings:manage"],

	// Backups are a full-site content export and must precede the generic
	// settings rules, which would otherwise let a settings:read token through.
	["/_emdash/api/settings/backups", "*", "admin"],

	// Settings — use granular scopes so tokens with settings:read or
	// settings:manage are not rejected at the middleware level.
	["/_emdash/api/settings", "GET", "settings:read"],
	["/_emdash/api/settings", "WRITE", "settings:manage"],

	// Multi-site management. Each route requires the scope of its own area, so
	// any deployment scope reaches the route, which refuses the wrong one.
	["/_emdash/api/multisite", "*", MULTISITE_ROUTE_SCOPES],
];

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Enforce API token scopes based on the request URL and HTTP method.
 * Returns a 403 Response if the scope is insufficient, or null if allowed.
 *
 * Session-authenticated requests (tokenScopes === undefined) are never checked.
 */
function enforceTokenScope(
	pathname: string,
	method: string,
	tokenScopes: string[] | undefined,
): Response | null {
	// Session auth — implicit full access, no scope restrictions
	if (!tokenScopes) return null;

	// MCP is authenticated here, but each tool enforces its own scope. A
	// blanket content:read/admin requirement would prevent plugin-scoped tokens
	// from reaching `mcp/server.ts`, where the actual tool policy lives.
	if (pathname === MCP_ENDPOINT_PATH) return null;

	const isWrite = WRITE_METHODS.has(method);

	for (const [prefix, ruleMethod, scope] of SCOPE_RULES) {
		// Match exact prefix or prefix followed by /
		if (pathname !== prefix && !pathname.startsWith(prefix + "/")) continue;

		// Check method match
		if (ruleMethod === "*" || (ruleMethod === "WRITE" && isWrite) || ruleMethod === method) {
			const anyOf = typeof scope === "string" ? [scope] : scope;
			if (anyOf.some((required) => hasScope(tokenScopes, required))) return null;

			return apiError(
				"INSUFFICIENT_SCOPE",
				`Token lacks required scope: ${anyOf.join(" or ")}`,
				403,
			);
		}
	}

	// No rule matched — default to admin scope (fail-closed)
	if (hasScope(tokenScopes, "admin")) return null;

	return apiError("INSUFFICIENT_SCOPE", "Token lacks required scope: admin", 403);
}
