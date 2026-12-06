/**
 * Rules for API tokens that hold deployment scopes (`multisite:*`, `audit:read`):
 * only a Deployment Admin holds one, and it must expire within
 * `DEPLOYMENT_TOKEN_MAX_DAYS`.
 */

import {
	DEPLOYMENT_TOKEN_MAX_DAYS,
	isDeploymentScope,
	Role,
	type DeploymentScope,
	type RoleLevel,
} from "@emdash-cms/auth";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The scopes that let a token reach the multi-site routes, each of which then
 * requires its own. Listed here, not read from `@emdash-cms/auth`, because the
 * middleware builds its rules when it loads; a test keeps the two lists equal.
 */
export const MULTISITE_ROUTE_SCOPES: readonly (DeploymentScope | "admin")[] = [
	"admin",
	"multisite:read",
	"multisite:sites",
	"multisite:people",
	"multisite:access",
	"multisite:teams",
	"multisite:plugins",
	"multisite:settings",
	"multisite:webhooks",
	"audit:read",
];

export function holdsDeploymentScope(scopes: readonly string[]): boolean {
	return scopes.some((scope) => isDeploymentScope(scope));
}

/**
 * Why a new token with deployment scopes can't have this expiry, or null when
 * it can. Tokens without deployment scopes are not limited.
 */
export function deploymentTokenExpiryError(
	scopes: readonly string[],
	expiresAt: string | undefined,
	now: Date = new Date(),
): string | null {
	if (!holdsDeploymentScope(scopes)) return null;
	if (!expiresAt) {
		return `Tokens with multi-site or audit scopes need an expiry date, at most ${DEPLOYMENT_TOKEN_MAX_DAYS} days ahead`;
	}
	const expires = new Date(expiresAt).getTime();
	if (Number.isNaN(expires) || expires <= now.getTime()) {
		return "The expiry date must be in the future";
	}
	if (expires - now.getTime() > DEPLOYMENT_TOKEN_MAX_DAYS * DAY_MS) {
		return `Tokens with multi-site or audit scopes expire at most ${DEPLOYMENT_TOKEN_MAX_DAYS} days ahead`;
	}
	return null;
}

/**
 * Whether a token may still act for its holder. A token with deployment scopes
 * stops working once its holder is no longer an Admin where it was issued (the
 * control plane on a multi-site deployment), is disabled, or when it has no
 * expiry.
 */
export function deploymentTokenUsable(
	scopes: readonly string[],
	holder: { role: RoleLevel; disabled?: boolean | null },
	expiresAt: string | null | undefined,
): boolean {
	if (!holdsDeploymentScope(scopes)) return true;
	if (holder.disabled) return false;
	if (holder.role < Role.ADMIN) return false;
	return !!expiresAt;
}
