/**
 * API token management client functions
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import {
	API_BASE,
	ApiResponseError,
	apiFetch,
	parseApiResponse,
	throwResponseError,
} from "./client.js";

// =============================================================================
// Types
// =============================================================================

/** API token info returned from the server */
export interface ApiTokenInfo {
	id: string;
	name: string;
	prefix: string;
	scopes: string[];
	userId: string;
	expiresAt: string | null;
	lastUsedAt: string | null;
	createdAt: string;
}

/** Result from creating a new token */
export interface ApiTokenCreateResult {
	/** Raw token — shown once, never stored */
	token: string;
	/** Token metadata */
	info: ApiTokenInfo;
}

/** Input for creating a new token */
export interface CreateApiTokenInput {
	name: string;
	scopes: string[];
	expiresAt?: string;
}

/**
 * Scope strings for personal API tokens (wire + UI iteration order).
 * Human-readable copy lives in `ApiTokenSettings` (`SCOPE_UI` + Lingui).
 */
export const API_TOKEN_SCOPES = {
	ContentRead: "content:read",
	ContentWrite: "content:write",
	MediaRead: "media:read",
	MediaWrite: "media:write",
	SchemaRead: "schema:read",
	SchemaWrite: "schema:write",
	TaxonomiesManage: "taxonomies:manage",
	MenusManage: "menus:manage",
	SettingsRead: "settings:read",
	SettingsManage: "settings:manage",
	McpTools: "mcp:tools",
	TransferExport: "transfer:export",
	TransferAnalyze: "transfer:analyze",
	TransferExecute: "transfer:execute",
	MultisiteRead: "multisite:read",
	MultisiteSites: "multisite:sites",
	MultisitePeople: "multisite:people",
	MultisiteAccess: "multisite:access",
	MultisiteTeams: "multisite:teams",
	MultisitePlugins: "multisite:plugins",
	MultisiteSettings: "multisite:settings",
	MultisiteWebhooks: "multisite:webhooks",
	AuditRead: "audit:read",
	Admin: "admin",
} as const;

export type ApiTokenScopeValue = (typeof API_TOKEN_SCOPES)[keyof typeof API_TOKEN_SCOPES];

/**
 * Scopes for managing a multi-site deployment. Only Deployment Admins hold
 * them, and tokens with them expire within 90 days.
 */
export const DEPLOYMENT_TOKEN_SCOPES: readonly ApiTokenScopeValue[] = [
	API_TOKEN_SCOPES.MultisiteRead,
	API_TOKEN_SCOPES.MultisiteSites,
	API_TOKEN_SCOPES.MultisitePeople,
	API_TOKEN_SCOPES.MultisiteAccess,
	API_TOKEN_SCOPES.MultisiteTeams,
	API_TOKEN_SCOPES.MultisitePlugins,
	API_TOKEN_SCOPES.MultisiteSettings,
	API_TOKEN_SCOPES.MultisiteWebhooks,
	API_TOKEN_SCOPES.AuditRead,
];

/**
 * What the "IT dashboard (mgneb desktop)" preset selects, for 30 days: every
 * deployment scope except granting resource access, which is chosen on its
 * own.
 */
export const IT_DASHBOARD_PRESET = {
	scopes: DEPLOYMENT_TOKEN_SCOPES.filter((scope) => scope !== API_TOKEN_SCOPES.MultisiteAccess),
	expiryDays: 30,
} as const;

/**
 * What the "Console" preset selects, for 30 days: reading the deployment,
 * and giving people access (invitations, roles and extra access).
 */
export const CONSOLE_PRESET = {
	scopes: [
		API_TOKEN_SCOPES.MultisiteRead,
		API_TOKEN_SCOPES.MultisitePeople,
		API_TOKEN_SCOPES.MultisiteAccess,
	],
	expiryDays: 30,
} as const;

/** Whether creating a token failed because the server wants a fresh sign-in first. */
export function needsReauthentication(error: unknown): boolean {
	return error instanceof ApiResponseError && error.code === "REAUTHENTICATION_REQUIRED";
}

export function isDeploymentTokenScope(scope: string): boolean {
	return (DEPLOYMENT_TOKEN_SCOPES as readonly string[]).includes(scope);
}

// =============================================================================
// API Functions
// =============================================================================

/**
 * Fetch all API tokens for the current user
 */
export async function fetchApiTokens(): Promise<ApiTokenInfo[]> {
	const response = await apiFetch(`${API_BASE}/admin/api-tokens`);
	const result = await parseApiResponse<{ items: ApiTokenInfo[] }>(
		response,
		i18n._(msg`Failed to fetch API tokens`),
	);
	return result.items;
}

/**
 * Create a new API token
 */
export async function createApiToken(input: CreateApiTokenInput): Promise<ApiTokenCreateResult> {
	const response = await apiFetch(`${API_BASE}/admin/api-tokens`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});

	return parseApiResponse<ApiTokenCreateResult>(response, i18n._(msg`Failed to create API token`));
}

/**
 * The signed-in Deployment Admin's tokens on the admin host of a multi-site
 * deployment, which the multi-site routes accept. Null when the person isn't a
 * Deployment Admin.
 */
export async function fetchDeploymentTokens(): Promise<ApiTokenInfo[] | null> {
	const response = await apiFetch(`${API_BASE}/multisite/tokens`);
	if (response.status === 403) return null;
	const result = await parseApiResponse<{ items: ApiTokenInfo[] }>(
		response,
		i18n._(msg`Failed to fetch API tokens`),
	);
	return result.items;
}

/** Creates a token with deployment scopes on the admin host. */
export async function createDeploymentToken(
	input: Required<CreateApiTokenInput>,
): Promise<ApiTokenCreateResult> {
	const response = await apiFetch(`${API_BASE}/multisite/tokens`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	return parseApiResponse<ApiTokenCreateResult>(response, i18n._(msg`Failed to create API token`));
}

export async function revokeDeploymentToken(id: string): Promise<void> {
	const response = await apiFetch(`${API_BASE}/multisite/tokens/${id}`, { method: "DELETE" });
	if (!response.ok) await throwResponseError(response, i18n._(msg`Failed to revoke API token`));
}

/**
 * Revoke (delete) an API token
 */
export async function revokeApiToken(id: string): Promise<void> {
	const response = await apiFetch(`${API_BASE}/admin/api-tokens/${id}`, {
		method: "DELETE",
	});

	if (!response.ok) await throwResponseError(response, i18n._(msg`Failed to revoke API token`));
}
