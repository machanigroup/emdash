import { Role, toRoleLevel, type RoleLevel } from "@emdash-cms/auth";

/**
 * Plain role names for a multi-site deployment. Each is exactly one EmDash
 * role level, held at one place: a site, a company (organization) or the
 * whole deployment, so naming a role never changes what it allows.
 */
export const ROLE_KEYS = [
	"viewer",
	"contributor",
	"author",
	"editor",
	"site_admin",
	"company_admin",
	"group_admin",
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

/** Where a role is held. */
export type RoleScope = "site" | "company" | "group";

export interface RoleCatalogueEntry {
	key: RoleKey;
	name: string;
	description: string;
	/** The EmDash role level it is. */
	emdashRole: RoleLevel;
	/** EmDash's own name for that level. */
	emdashRoleName: string;
	/** Where it can be set: on a site, as the company role, or for the deployment. */
	scopes: RoleScope[];
	/** Whether invitations and the Users page can give it. Group admin never can. */
	grantable: boolean;
}

export const ROLE_CATALOGUE: readonly RoleCatalogueEntry[] = [
	{
		key: "viewer",
		name: "Viewer",
		description: "Reads content and media and searches. Changes nothing.",
		emdashRole: Role.SUBSCRIBER,
		emdashRoleName: "Subscriber",
		scopes: ["site", "company"],
		grantable: true,
	},
	{
		key: "contributor",
		name: "Contributor",
		description: "Writes drafts, uploads media and comments in the editor. Can't publish.",
		emdashRole: Role.CONTRIBUTOR,
		emdashRoleName: "Contributor",
		scopes: ["site", "company"],
		grantable: true,
	},
	{
		key: "author",
		name: "Author",
		description: "Edits, publishes and deletes their own work.",
		emdashRole: Role.AUTHOR,
		emdashRoleName: "Author",
		scopes: ["site", "company"],
		grantable: true,
	},
	{
		key: "editor",
		name: "Editor",
		description:
			"Edits, publishes and deletes anyone's work, and manages categories, tags, menus and comments.",
		emdashRole: Role.EDITOR,
		emdashRoleName: "Editor",
		scopes: ["site", "company"],
		grantable: true,
	},
	{
		key: "site_admin",
		name: "Site admin",
		description:
			"Runs one site: its settings, content types, plugins and redirects, and invites people to it.",
		emdashRole: Role.ADMIN,
		emdashRoleName: "Admin",
		scopes: ["site"],
		grantable: true,
	},
	{
		key: "company_admin",
		name: "Company admin",
		description: "Runs every site of the company and manages its people, teams and roles.",
		emdashRole: Role.ADMIN,
		emdashRoleName: "Admin",
		scopes: ["company"],
		grantable: true,
	},
	{
		key: "group_admin",
		name: "Group admin",
		description: "Runs the whole deployment: companies, sites, site health and IT tokens.",
		emdashRole: Role.ADMIN,
		emdashRoleName: "Admin",
		scopes: ["group"],
		grantable: false,
	},
];

/** The role keys an invitation or site override can give. */
export const GRANTABLE_ROLE_KEYS = [
	"viewer",
	"contributor",
	"author",
	"editor",
	"site_admin",
	"company_admin",
] as const;

export type GrantableRoleKey = (typeof GRANTABLE_ROLE_KEYS)[number];

/**
 * The role a site override holds when the person has no access to that site,
 * though they keep their company role everywhere else. Never a role level:
 * it only appears in `_emdash_site_role_overrides` and pending invitations.
 */
export const NO_ACCESS = 0;

/** A site override: a role level, or {@link NO_ACCESS}. */
export type SiteRoleLevel = RoleLevel | typeof NO_ACCESS;

/** A stored site override as a {@link SiteRoleLevel}. */
export function toSiteRoleLevel(value: number): SiteRoleLevel {
	return value === NO_ACCESS ? NO_ACCESS : toRoleLevel(value);
}

/** The EmDash role level a role key stands for. */
export function roleLevelFor(key: GrantableRoleKey): RoleLevel {
	const entry = ROLE_CATALOGUE.find((role) => role.key === key);
	if (!entry) throw new Error(`Unknown role: ${key}`);
	return entry.emdashRole;
}

/** The role key for a company role level: Admin is Company admin. */
export function companyRoleKey(level: RoleLevel): GrantableRoleKey {
	return level >= Role.ADMIN ? "company_admin" : siteRoleKeyBelowAdmin(level);
}

/** The role key for a site role level: Admin is Site admin. */
export function siteRoleKey(level: RoleLevel): GrantableRoleKey {
	return level >= Role.ADMIN ? "site_admin" : siteRoleKeyBelowAdmin(level);
}

function siteRoleKeyBelowAdmin(level: RoleLevel): GrantableRoleKey {
	if (level >= Role.EDITOR) return "editor";
	if (level >= Role.AUTHOR) return "author";
	if (level >= Role.CONTRIBUTOR) return "contributor";
	return "viewer";
}
