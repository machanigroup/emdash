import type { Generated } from "kysely";

export interface OrganizationTable {
	id: string;
	slug: string;
	name: string;
	created_at: Generated<string>;
	updated_at: Generated<string>;
}

export type SiteStatus = "active" | "disabled";

export interface SiteTable {
	id: string;
	org_id: string;
	slug: string;
	name: string;
	database_ref: string;
	storage_ref: string | null;
	status: SiteStatus;
	/** JSON array of the site's content locales, or null to use every locale the deployment configures. */
	locales: string | null;
	created_at: Generated<string>;
	updated_at: Generated<string>;
}

export interface SiteHostTable {
	hostname: string;
	site_id: string;
	is_primary: Generated<number>;
}

export interface OrgMemberTable {
	org_id: string;
	user_id: string;
	role: number;
	created_at: Generated<string>;
	/** 1 when the membership came from a Site admin's invitation: sites added later give no access. */
	site_limited: Generated<number>;
}

export interface SiteRoleOverrideTable {
	site_id: string;
	user_id: string;
	role: number;
}

export interface SiteHandoffTable {
	token_hash: string;
	user_id: string;
	site_id: string;
	expires_at: string;
}

export interface OrgInviteTable {
	org_id: string;
	email: string;
	role: number;
	invited_by: string | null;
	created_at: string;
	/** Null only for invitations written by code that predates expiry. */
	expires_at: string | null;
	/** 1 for a Site admin's invitation, limited to the sites it names. */
	site_limited: Generated<number>;
}

/** A plugin store setting, such as the encrypted GitHub token. */
export interface PluginStoreSettingTable {
	name: string;
	value: string;
	updated_by: string | null;
	updated_at: string;
}

/** A GitHub repository (`owner/name`) the plugin store may read releases from. */
export interface PluginStoreRepoTable {
	repo: string;
	added_by: string | null;
	added_at: string;
}

/** A plugin found in an allowed repository's releases, keyed by its plugin ID (slug). */
export interface PluginStoreListingTable {
	slug: string;
	repo: string;
	name: string | null;
	description: string | null;
	latest_version: string | null;
	tag: string | null;
	release_url: string | null;
	release_notes: string | null;
	published_at: string | null;
	/** JSON array of the capabilities the latest release's manifest declares. */
	capabilities: string | null;
	/** JSON array of `{ name, public }` for the routes the latest release declares. */
	routes: string | null;
	/** JSON array of `{ type, label }` for the Portable Text blocks the latest release declares. */
	blocks: string | null;
	bundle_sha256: string | null;
	/** Why the latest release couldn't be read, or null. */
	error: string | null;
	approved: number;
	approved_by: string | null;
	approved_at: string | null;
	checked_at: string | null;
}

export interface TeamTable {
	id: string;
	org_id: string;
	slug: string;
	name: string;
	created_at: Generated<string>;
	updated_at: Generated<string>;
}

export interface TeamMemberTable {
	team_id: string;
	user_id: string;
	created_at: Generated<string>;
}

/** Teams an invitation adds the person to when they accept it. */
export interface OrgInviteTeamTable {
	org_id: string;
	email: string;
	team_id: string;
}

/** A role an invitation gives on one site instead of its company role. */
export interface OrgInviteSiteTable {
	org_id: string;
	email: string;
	site_id: string;
	role: number;
}

/** Extra access an invitation gives: `object` such as `collection:{siteId}/posts`, and a relation on it. */
export interface OrgInviteGrantTable {
	org_id: string;
	email: string;
	object: string;
	relation: string;
}

/** The first answer to an invitation call made with an `Idempotency-Key`, kept for 24 hours. */
export interface InvitationRequestTable {
	/** Who called: the token id, or the user id for a session. */
	caller: string;
	idempotency_key: string;
	request_hash: string;
	status: number;
	body: string;
	created_at: Generated<string>;
}

export interface CustomRoleTable {
	id: string;
	org_id: string;
	slug: string;
	name: string;
	description: string | null;
	/** "none", "upload" or "manage". */
	media_access: Generated<string>;
	/** "none" or "view". */
	settings_access: Generated<string>;
	created_at: Generated<string>;
	updated_at: Generated<string>;
}

/** Brand-kit roles a Group library asset can play for its company. */
export type BrandRole = "logo_light" | "logo_dark" | "icon" | "photography";

/** An asset in the Group library, shared by every site of the deployment. */
export interface GroupMediaTable {
	id: string;
	/** The company folder it lives in, or null for group-wide assets. */
	org_id: string | null;
	brand_role: BrandRole | null;
	filename: string;
	mime_type: string;
	size: number | null;
	width: number | null;
	height: number | null;
	storage_key: string;
	alt: string | null;
	caption: string | null;
	photographer: string | null;
	credit: string | null;
	licence: string | null;
	/** ISO date the licence ends, or null when it doesn't. */
	licence_expires_at: string | null;
	blurhash: string | null;
	dominant_color: string | null;
	created_by: string | null;
	created_at: Generated<string>;
	updated_at: Generated<string>;
}

/** One action a custom role allows on one collection, or on every collection when `collection` is "*". */
export interface CustomRoleGrantTable {
	role_id: string;
	collection: string;
	action: string;
}

/** A custom role given to a person or a team, on one site or, when `site_id` is null, the whole organization. */
export interface CustomRoleAssignmentTable {
	id: string;
	role_id: string;
	org_id: string;
	site_id: string | null;
	user_id: string | null;
	team_id: string | null;
	created_at: Generated<string>;
}

/**
 * A relationship tuple: `subject` (optionally `subject#subject_relation`, a
 * userset such as `team:t1#member`) has `relation` on `object`.
 * `subject_relation` is "" when the subject is a single object.
 */
export interface FgaTupleTable {
	object_type: string;
	object_id: string;
	relation: string;
	subject_type: string;
	subject_id: string;
	subject_relation: Generated<string>;
	/** The organization the object belongs to; its tuples go when it does. */
	org_id: string;
	/** The site the object belongs to, or null for organization and team objects. */
	site_id: string | null;
	created_by: string | null;
	created_at: Generated<string>;
}

export interface GroupMediaTagTable {
	media_id: string;
	tag: string;
}

/** A company allowed to use an asset. An asset with none is open to every company. */
export interface GroupMediaOrgTable {
	media_id: string;
	org_id: string;
}

/** People who may add to, edit and delete from the Group library, besides Deployment Admins. */
export interface BrandAdminTable {
	user_id: string;
	added_by: string | null;
	added_at: Generated<string>;
}

export type BrandTokenKind = "colour" | "font";

/** A colour or font in a company's brand kit. */
export interface BrandKitTokenTable {
	id: string;
	org_id: string;
	kind: BrandTokenKind;
	name: string;
	value: string;
	sort_order: Generated<number>;
}

/** Tables in the control-plane database, which is separate from every site database. */
export interface ControlPlaneDatabase {
	_emdash_plugin_store_settings: PluginStoreSettingTable;
	_emdash_plugin_store_repos: PluginStoreRepoTable;
	_emdash_plugin_store_listings: PluginStoreListingTable;
	_emdash_site_handoffs: SiteHandoffTable;
	_emdash_org_invites: OrgInviteTable;
	_emdash_orgs: OrganizationTable;
	_emdash_sites: SiteTable;
	_emdash_site_hosts: SiteHostTable;
	_emdash_org_members: OrgMemberTable;
	_emdash_site_role_overrides: SiteRoleOverrideTable;
	_emdash_teams: TeamTable;
	_emdash_team_members: TeamMemberTable;
	_emdash_org_invite_teams: OrgInviteTeamTable;
	_emdash_org_invite_sites: OrgInviteSiteTable;
	_emdash_org_invite_grants: OrgInviteGrantTable;
	_emdash_invitation_requests: InvitationRequestTable;
	_emdash_custom_roles: CustomRoleTable;
	_emdash_custom_role_grants: CustomRoleGrantTable;
	_emdash_custom_role_assignments: CustomRoleAssignmentTable;
	_emdash_group_media: GroupMediaTable;
	_emdash_group_media_tags: GroupMediaTagTable;
	_emdash_group_media_orgs: GroupMediaOrgTable;
	_emdash_brand_admins: BrandAdminTable;
	_emdash_brand_kit_tokens: BrandKitTokenTable;
	_emdash_fga_tuples: FgaTupleTable;
}

export interface Organization {
	id: string;
	slug: string;
	name: string;
}

export interface Site {
	id: string;
	orgId: string;
	slug: string;
	name: string;
	databaseRef: string;
	storageRef: string | null;
	status: SiteStatus;
}
