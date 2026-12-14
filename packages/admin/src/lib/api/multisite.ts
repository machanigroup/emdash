/**
 * Organizations, sites, and members of a multi-site deployment
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

const BASE = `${API_BASE}/multisite`;

export interface SwitcherSite {
	id: string;
	name: string;
	orgId: string;
	orgName: string;
	role: number;
	url: string | null;
	/** The logo saved in the site's settings; null or absent when it has none the admin can load. */
	logoUrl?: string | null;
}

export interface OrganizationSummary {
	id: string;
	slug: string;
	name: string;
	role: number | null;
	siteCount: number;
	memberCount: number;
}

export interface OrganizationSite {
	id: string;
	orgId: string;
	slug: string;
	name: string;
	databaseRef: string;
	storageRef: string | null;
	status: "active" | "disabled";
	hostnames: string[];
	primaryHostname: string | null;
	url: string | null;
	/** The site's content locales, or null when it uses every locale the deployment configures. */
	locales?: string[] | null;
	/** The logo saved in the site's settings; present only for people who can manage sites. */
	logo?: SiteLogo | null;
}

export interface SiteLogo {
	mediaId: string;
	/** Absolute URL of the image, or null when the site's media has no public address. */
	url: string | null;
}

export interface OrganizationMember {
	userId: string;
	email: string | null;
	name: string | null;
	/** Absent from older servers. */
	avatarUrl?: string | null;
	/** When they last signed in, or null if never. Absent from older servers. */
	lastLoginAt?: string | null;
	role: number;
	/** Sites with a different role; role 0 is no access to that site. */
	siteRoles: Array<{ siteId: string; role: number }>;
}

export interface OrganizationInvite {
	email: string;
	role: number;
	createdAt: string;
	/** Absent from older servers, whose invitations don't expire. */
	expiresAt?: string;
	expired?: boolean;
	/** Teams the person joins on accepting. Absent from older servers. */
	teamIds?: string[];
}

/** A group of an organization's members, such as Marketing or Legal. */
export interface OrganizationTeam {
	id: string;
	orgId: string;
	slug: string;
	name: string;
	/** Members of the team, in the order they joined it. */
	memberIds: string[];
}

/** What a custom role can do on a collection. */
export type CollectionAction = "view" | "create" | "edit" | "publish" | "delete" | "approve";
export type MediaAccess = "none" | "upload" | "manage";
export type SettingsAccess = "none" | "view";

/** The actions a custom role allows on one collection, or on every collection when `collection` is "*". */
export interface CustomRoleGrant {
	collection: string;
	actions: CollectionAction[];
}

/** Who holds a custom role: a person or a team, on one site or the whole organization when `siteId` is null. */
export interface CustomRoleAssignment {
	id: string;
	roleId: string;
	siteId: string | null;
	userId: string | null;
	teamId: string | null;
}

/** A role an organization defines on top of the built-in ones. */
export interface CustomRole {
	id: string;
	orgId: string;
	slug: string;
	name: string;
	description: string | null;
	grants: CustomRoleGrant[];
	media: MediaAccess;
	settings: SettingsAccess;
	assignments: CustomRoleAssignment[];
}

export interface CustomRoleInput {
	name: string;
	slug: string;
	description: string | null;
	grants: CustomRoleGrant[];
	media: MediaAccess;
	settings: SettingsAccess;
}

/** A collection of one or more of an organization's sites. */
export interface OrganizationCollection {
	slug: string;
	label: string;
	siteIds: string[];
}

export interface OrganizationDetail {
	id: string;
	slug: string;
	name: string;
	viewerRole: number | null;
	canManageMembers: boolean;
	canManageSites: boolean;
	/** The content locales sites can choose from; null or absent when the deployment has one. */
	contentLocales?: { defaultLocale: string; locales: string[] } | null;
	sites: OrganizationSite[];
	members: OrganizationMember[];
	invites: OrganizationInvite[];
	/** The organization's teams, ordered by name. Absent from older servers. */
	teams?: OrganizationTeam[];
	/** Whether adding members sends them an invitation email. Absent from older servers. */
	inviteEmail?: boolean;
	/** Whether the viewer manages resource access: the deployment turns it on and they manage members. */
	resourceAccess?: boolean;
	/** The organization's custom roles, ordered by name. Absent from older servers. */
	roles?: CustomRole[];
}

/**
 * What happened to an invitation email: sent; held back by the organization's daily limit or its per-minute limit; or
 * refused by the email provider.
 */
export type InviteEmailDelivery = "sent" | "daily_limit" | "rate_limited" | "failed";

export interface AddMemberResult {
	status: "added" | "invited";
	/** The account invitation link to share by hand, when no email went out. */
	inviteUrl?: string;
	/** Absent when no email provider is active. */
	emailDelivery?: InviteEmailDelivery;
}

export interface ResendInviteResult {
	email: string;
	expiresAt: string;
	inviteUrl?: string;
	emailDelivery?: InviteEmailDelivery;
}

export interface InviteEmailPreview {
	subject: string;
	html: string;
	text: string;
	/** Whether an email provider is active. */
	canSend: boolean;
}

export interface CreateSiteInput {
	slug: string;
	name: string;
	databaseRef: string;
	storageRef?: string | null;
	hostnames: string[];
}

export interface UpdateSiteInput {
	name?: string;
	status?: "active" | "disabled";
	/** Every hostname of the site; the first is its primary one. */
	hostnames?: string[];
	/** The site's content locales, or null for every locale the deployment configures. */
	locales?: string[] | null;
}

function json(method: string, body?: unknown): RequestInit {
	return {
		method,
		headers: body === undefined ? undefined : { "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	};
}

export async function fetchSwitcherSites(): Promise<SwitcherSite[]> {
	const response = await apiFetch(`${BASE}/sites`);
	const data = await parseApiResponse<{ items: SwitcherSite[] }>(
		response,
		i18n._(msg`Failed to load sites`),
	);
	return data.items;
}

export async function fetchOrganizations(options: { signal?: AbortSignal } = {}): Promise<{
	items: OrganizationSummary[];
	canCreate: boolean;
	/** Whether the user can open site health and the audit history of every site. */
	canMonitor?: boolean;
}> {
	const response = await apiFetch(`${BASE}/orgs`, { signal: options.signal });
	return parseApiResponse(response, i18n._(msg`Failed to load organizations`));
}

/** One page of organizations in slug order, for the Organizations list. */
export async function fetchOrganizationsPage(input: {
	cursor?: string;
	limit?: number;
	search?: string;
}): Promise<{
	items: OrganizationSummary[];
	nextCursor?: string;
	canCreate: boolean;
	canMonitor?: boolean;
}> {
	const params = new URLSearchParams({ limit: String(input.limit ?? 50) });
	if (input.cursor) params.set("cursor", input.cursor);
	if (input.search) params.set("search", input.search);
	const response = await apiFetch(`${BASE}/orgs?${params}`);
	return parseApiResponse(response, i18n._(msg`Failed to load organizations`));
}

export async function createOrganization(input: {
	slug: string;
	name: string;
}): Promise<{ id: string }> {
	const response = await apiFetch(`${BASE}/orgs`, json("POST", input));
	return parseApiResponse(response, i18n._(msg`Failed to create organization`));
}

export async function fetchOrganization(orgId: string): Promise<OrganizationDetail> {
	const response = await apiFetch(`${BASE}/orgs/${encodeURIComponent(orgId)}`);
	return parseApiResponse(response, i18n._(msg`Failed to load organization`));
}

export async function renameOrganization(orgId: string, name: string): Promise<void> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}`,
		json("PATCH", { name }),
	);
	await parseApiResponse(response, i18n._(msg`Failed to rename organization`));
}

export async function fetchSiteRefs(): Promise<{ databases: string[]; storages: string[] }> {
	const response = await apiFetch(`${BASE}/refs`);
	return parseApiResponse(response, i18n._(msg`Failed to load site storage options`));
}

export async function createSite(orgId: string, input: CreateSiteInput): Promise<{ id: string }> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/sites`,
		json("POST", input),
	);
	return parseApiResponse(response, i18n._(msg`Failed to add site`));
}

export async function updateSite(siteId: string, input: UpdateSiteInput): Promise<void> {
	const response = await apiFetch(
		`${BASE}/sites/${encodeURIComponent(siteId)}`,
		json("PATCH", input),
	);
	await parseApiResponse(response, i18n._(msg`Failed to update site`));
}

/** Sets the site's logo to an image in its media library, or removes it with `null`. */
export async function setSiteLogo(
	siteId: string,
	mediaId: string | null,
): Promise<SiteLogo | null> {
	const response = await apiFetch(
		`${BASE}/sites/${encodeURIComponent(siteId)}/logo`,
		json("PUT", { mediaId }),
	);
	const data = await parseApiResponse<{ logo: SiteLogo | null }>(
		response,
		i18n._(msg`Failed to change the logo`),
	);
	return data.logo;
}

/** Adds an image to the site's media library and makes it the site's logo. */
export async function uploadSiteLogo(siteId: string, file: File): Promise<SiteLogo | null> {
	const body = new FormData();
	body.append("file", file);
	const response = await apiFetch(`${BASE}/sites/${encodeURIComponent(siteId)}/logo`, {
		method: "POST",
		body,
	});
	const data = await parseApiResponse<{ logo: SiteLogo | null }>(
		response,
		i18n._(msg`Failed to upload the logo`),
	);
	return data.logo;
}

/** Adds a member, or invites the email; `teamIds` puts them in those teams, now or when they accept. */
export async function addMember(
	orgId: string,
	input: { email: string; role: number; teamIds?: string[] },
): Promise<AddMemberResult> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/members`,
		json("POST", input),
	);
	return parseApiResponse(response, i18n._(msg`Failed to add member`));
}

function teamPath(orgId: string, teamId?: string): string {
	const base = `${BASE}/orgs/${encodeURIComponent(orgId)}/teams`;
	return teamId ? `${base}/${encodeURIComponent(teamId)}` : base;
}

export async function createTeam(
	orgId: string,
	input: { name: string; slug: string },
): Promise<OrganizationTeam> {
	const response = await apiFetch(teamPath(orgId), json("POST", input));
	return parseApiResponse(response, i18n._(msg`Failed to create the team`));
}

/** Renames a team or changes its slug. */
export async function updateTeam(
	orgId: string,
	teamId: string,
	input: { name?: string; slug?: string },
): Promise<OrganizationTeam> {
	const response = await apiFetch(teamPath(orgId, teamId), json("PATCH", input));
	return parseApiResponse(response, i18n._(msg`Failed to save the team`));
}

export async function deleteTeam(orgId: string, teamId: string): Promise<void> {
	const response = await apiFetch(teamPath(orgId, teamId), json("DELETE"));
	await parseApiResponse(response, i18n._(msg`Failed to delete the team`));
}

export async function addTeamMember(orgId: string, teamId: string, userId: string): Promise<void> {
	const response = await apiFetch(
		`${teamPath(orgId, teamId)}/members/${encodeURIComponent(userId)}`,
		json("PUT"),
	);
	await parseApiResponse(response, i18n._(msg`Failed to add the team member`));
}

export async function removeTeamMember(
	orgId: string,
	teamId: string,
	userId: string,
): Promise<void> {
	const response = await apiFetch(
		`${teamPath(orgId, teamId)}/members/${encodeURIComponent(userId)}`,
		json("DELETE"),
	);
	await parseApiResponse(response, i18n._(msg`Failed to remove the team member`));
}

function rolePath(orgId: string, roleId?: string): string {
	const base = `${BASE}/orgs/${encodeURIComponent(orgId)}/roles`;
	return roleId ? `${base}/${encodeURIComponent(roleId)}` : base;
}

export async function fetchOrganizationCollections(
	orgId: string,
): Promise<OrganizationCollection[]> {
	const response = await apiFetch(`${BASE}/orgs/${encodeURIComponent(orgId)}/collections`);
	const data = await parseApiResponse<{ items: OrganizationCollection[] }>(
		response,
		i18n._(msg`Failed to load collections`),
	);
	return data.items;
}

export async function createCustomRole(orgId: string, input: CustomRoleInput): Promise<CustomRole> {
	const response = await apiFetch(rolePath(orgId), json("POST", input));
	return parseApiResponse(response, i18n._(msg`Failed to create the role`));
}

/** Replaces a role's name and permissions. It applies on each holder's next request. */
export async function updateCustomRole(
	orgId: string,
	roleId: string,
	input: CustomRoleInput,
): Promise<CustomRole> {
	const response = await apiFetch(rolePath(orgId, roleId), json("PUT", input));
	return parseApiResponse(response, i18n._(msg`Failed to save the role`));
}

export async function deleteCustomRole(orgId: string, roleId: string): Promise<void> {
	const response = await apiFetch(rolePath(orgId, roleId), json("DELETE"));
	await parseApiResponse(response, i18n._(msg`Failed to delete the role`));
}

/** Gives a role to a member or a team, on one site or, with `siteId` null, the whole organization. */
export async function assignCustomRole(
	orgId: string,
	roleId: string,
	target: { siteId: string | null; userId?: string; teamId?: string },
): Promise<void> {
	const response = await apiFetch(`${rolePath(orgId, roleId)}/assignments`, json("POST", target));
	await parseApiResponse(response, i18n._(msg`Failed to give the role`));
}

export async function unassignCustomRole(
	orgId: string,
	roleId: string,
	assignmentId: string,
): Promise<void> {
	const response = await apiFetch(
		`${rolePath(orgId, roleId)}/assignments/${encodeURIComponent(assignmentId)}`,
		json("DELETE"),
	);
	await parseApiResponse(response, i18n._(msg`Failed to take the role back`));
}

export async function updateMemberRole(orgId: string, userId: string, role: number): Promise<void> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
		json("PATCH", { role }),
	);
	await parseApiResponse(response, i18n._(msg`Failed to change role`));
}

export async function removeMember(orgId: string, userId: string): Promise<void> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
		json("DELETE"),
	);
	await parseApiResponse(response, i18n._(msg`Failed to remove member`));
}

export async function cancelInvite(orgId: string, email: string): Promise<void> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/invites/${encodeURIComponent(email)}`,
		json("DELETE"),
	);
	await parseApiResponse(response, i18n._(msg`Failed to cancel invitation`));
}

/** Renews a pending invitation for 7 more days and sends its email again when an email provider is active. */
export async function resendInvite(orgId: string, email: string): Promise<ResendInviteResult> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/invites/${encodeURIComponent(email)}/resend`,
		json("POST"),
	);
	return parseApiResponse(response, i18n._(msg`Failed to resend the invitation`));
}

/** The invitation email as `email` would receive it for `role`, rendered without sending it. */
export async function fetchInviteEmailPreview(
	orgId: string,
	input: { role: number; email?: string },
): Promise<InviteEmailPreview> {
	const params = new URLSearchParams({ role: String(input.role) });
	if (input.email) params.set("email", input.email);
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/invite-email?${params.toString()}`,
	);
	return parseApiResponse(response, i18n._(msg`Failed to load the email preview`));
}

/** Sends the signed-in admin a test copy of the invitation email. */
export async function sendTestInviteEmail(
	orgId: string,
	input: { role: number },
): Promise<{ to: string; emailDelivery: InviteEmailDelivery }> {
	const response = await apiFetch(
		`${BASE}/orgs/${encodeURIComponent(orgId)}/invite-email`,
		json("POST", input),
	);
	return parseApiResponse(response, i18n._(msg`Failed to send the test email`));
}

/** Sets a member's role on one site, or clears it with `null` to use their organization role. */
export async function setSiteRole(
	siteId: string,
	userId: string,
	role: number | null,
): Promise<void> {
	const path = `${BASE}/sites/${encodeURIComponent(siteId)}/roles/${encodeURIComponent(userId)}`;
	const response = await apiFetch(path, role === null ? json("DELETE") : json("PUT", { role }));
	await parseApiResponse(response, i18n._(msg`Failed to change site role`));
}

export interface SiteAccountImport {
	imported: number;
	linked: number;
	conflicts: string[];
}

/** Copies a site's existing accounts into the deployment and the site's organization. */
export async function importSiteAccounts(siteId: string): Promise<SiteAccountImport> {
	const response = await apiFetch(
		`${BASE}/sites/${encodeURIComponent(siteId)}/import-accounts`,
		json("POST"),
	);
	return parseApiResponse(response, i18n._(msg`Failed to import accounts`));
}

/** A link that opens `path` on the site's own hostname, signed in. */
export async function createSiteSignInLink(siteId: string, path = "/"): Promise<string> {
	const params = new URLSearchParams({ site: siteId, redirect: path });
	const response = await apiFetch(`${BASE}/handoff?${params}`, { method: "POST" });
	const data = await parseApiResponse<{ url: string }>(
		response,
		i18n._(msg`Failed to open the site`),
	);
	return data.url;
}

export interface PersonSummary {
	userId: string;
	email: string;
	name: string | null;
	deploymentRole: number;
	disabled: boolean;
	lastLoginAt: string | null;
	activeSessions: number;
	organizations: Array<{
		orgId: string;
		orgName: string;
		role: number;
		siteRoles: Array<{ siteId: string; siteName: string; role: number }>;
	}>;
}

export interface PeoplePage {
	items: PersonSummary[];
	nextCursor?: string;
	canManageSessions: boolean;
}

export async function fetchPeople(
	input: { cursor?: string; limit?: number; search?: string } = {},
	options: { signal?: AbortSignal } = {},
): Promise<PeoplePage> {
	const params = new URLSearchParams();
	if (input.cursor) params.set("cursor", input.cursor);
	if (input.limit) params.set("limit", String(input.limit));
	if (input.search) params.set("search", input.search);
	const query = params.size > 0 ? `?${params}` : "";
	const response = await apiFetch(`${BASE}/people${query}`, { signal: options.signal });
	return parseApiResponse(response, i18n._(msg`Failed to load people`));
}

/** Signs a person out of the admin and their sites' own addresses. */
export async function endPersonSessions(userId: string): Promise<{ revoked: number }> {
	const response = await apiFetch(
		`${BASE}/people/${encodeURIComponent(userId)}/sessions`,
		json("DELETE"),
	);
	return parseApiResponse(response, i18n._(msg`Failed to sign the person out`));
}

/** Reloads the admin on another site. */
export function switchToSite(siteId: string): void {
	window.location.assign(`/_emdash/admin?site=${encodeURIComponent(siteId)}`);
}

/** An application, such as an AI client, the signed-in person connected to one of their sites. */
export interface ConnectedApplication {
	id: string;
	clientId: string | null;
	clientName: string | null;
	clientType: string;
	site: { id: string; name: string } | null;
	scopes: string[];
	createdAt: string;
	expiresAt: string;
}

export async function fetchConnectedApplications(): Promise<ConnectedApplication[]> {
	const response = await apiFetch(`${BASE}/connections`);
	const data = await parseApiResponse<{ items: ConnectedApplication[] }>(
		response,
		i18n._(msg`Failed to load connected applications`),
	);
	return data.items;
}

export async function revokeConnectedApplication(id: string): Promise<void> {
	const response = await apiFetch(`${BASE}/connections/${encodeURIComponent(id)}`, json("DELETE"));
	await parseApiResponse(response, i18n._(msg`Failed to disconnect the application`));
}

/** A grant on one of an organization's resources. */
export interface AccessGrant {
	/** Such as `collection:{siteId}/posts` or `entry:{siteId}/posts/{entryId}`. */
	object: string;
	relation: string;
	/** `user:{id}`, or `team:{id}#member` for everyone in a team. */
	subject: string;
	siteId: string | null;
	createdBy: string | null;
	createdAt: string;
}

export interface AccessGrantInput {
	object: string;
	relation: string;
	subject: string;
}

export interface AccessPage {
	items: AccessGrant[];
	nextCursor?: string;
}

function accessPath(orgId: string): string {
	return `${BASE}/orgs/${encodeURIComponent(orgId)}/access`;
}

export async function fetchAccessGrants(
	orgId: string,
	query: { siteId?: string; cursor?: string; limit?: number },
): Promise<AccessPage> {
	const params = new URLSearchParams();
	if (query.siteId) params.set("siteId", query.siteId);
	if (query.cursor) params.set("cursor", query.cursor);
	if (query.limit) params.set("limit", String(query.limit));
	const response = await apiFetch(`${accessPath(orgId)}?${params}`);
	return parseApiResponse(response, i18n._(msg`Failed to load access`));
}

export async function grantAccess(
	orgId: string,
	input: AccessGrantInput,
): Promise<{ grant: AccessGrant; created: boolean }> {
	const response = await apiFetch(accessPath(orgId), json("POST", input));
	return parseApiResponse(response, i18n._(msg`Failed to grant access`));
}

export async function revokeAccess(orgId: string, input: AccessGrantInput): Promise<void> {
	const response = await apiFetch(accessPath(orgId), json("DELETE", input));
	await parseApiResponse(response, i18n._(msg`Failed to remove access`));
}
