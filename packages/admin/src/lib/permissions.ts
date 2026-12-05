/**
 * Minimum role for the permissions that decide which admin areas to offer.
 * Mirrors `Permissions` in `@emdash-cms/auth`; the server still enforces every
 * one of them. `tests/lib/permissions-contract.test.ts` fails when they drift.
 *
 * On the shared admin of a multi-site deployment, the current user's role is
 * their effective role on the site being managed.
 */
export const PERMISSION_MIN_ROLE = {
	"content:create": 20,
	"content:read_drafts": 20,
	"content:edit_any": 40,
	"releases:read": 20,
	"media:upload": 20,
	"tasks:create": 20,
	"comments:moderate": 40,
	"menus:manage": 40,
	"widgets:manage": 40,
	"sections:manage": 40,
	"bylines:manage": 40,
	"taxonomies:manage": 40,
	"plugins:read": 40,
	"redirects:manage": 50,
	"users:manage": 50,
	"settings:manage": 50,
	"schema:manage": 50,
	"plugins:manage": 50,
	"import:execute": 50,
	"backups:manage": 50,
	"transfer:export": 50,
	"orgs:members": 50,
	"auth:manage_own_credentials": 10,
} as const;

export type AdminPermission = keyof typeof PERMISSION_MIN_ROLE;

export function hasAdminPermission(
	user: { role: number } | null | undefined,
	permission: AdminPermission,
): boolean {
	return !!user && user.role >= PERMISSION_MIN_ROLE[permission];
}
