import type { Kysely, Transaction } from "kysely";

import { MultiSiteError } from "./errors.js";
import { parseObject } from "./fga/model.js";
import { writeTuple } from "./fga/tuples.js";
import { type SiteRoleLevel, toSiteRoleLevel } from "./role-catalogue.js";
import type { ControlPlaneDatabase } from "./types.js";

type Db = Kysely<ControlPlaneDatabase> | Transaction<ControlPlaneDatabase>;

/** A role a pending invitation gives on one site instead of its company role. */
export interface InviteSiteRole {
	siteId: string;
	/** A role level, or `NO_ACCESS`. */
	role: SiteRoleLevel;
}

/** Extra access a pending invitation gives, such as `collection:{siteId}/posts` with `editor`. */
export interface InviteGrant {
	object: string;
	relation: string;
}

export interface InviteAccess {
	sites: InviteSiteRole[];
	grants: InviteGrant[];
}

/** The site roles and extra access a pending invitation gives besides its company role. */
export async function getInviteAccess(db: Db, orgId: string, email: string): Promise<InviteAccess> {
	const normalized = email.trim().toLowerCase();
	const [sites, grants] = await Promise.all([
		db
			.selectFrom("_emdash_org_invite_sites")
			.select(["site_id", "role"])
			.where("org_id", "=", orgId)
			.where("email", "=", normalized)
			.orderBy("site_id")
			.execute(),
		db
			.selectFrom("_emdash_org_invite_grants")
			.select(["object", "relation"])
			.where("org_id", "=", orgId)
			.where("email", "=", normalized)
			.orderBy("object")
			.orderBy("relation")
			.execute(),
	]);
	return {
		sites: sites.map((row) => ({ siteId: row.site_id, role: toSiteRoleLevel(row.role) })),
		grants: grants.map((row) => ({ object: row.object, relation: row.relation })),
	};
}

/**
 * Replaces the site roles a pending invitation gives. Every site must belong
 * to the organization.
 */
export async function setInviteSites(
	db: Db,
	orgId: string,
	email: string,
	sites: readonly InviteSiteRole[],
): Promise<void> {
	const normalized = email.trim().toLowerCase();
	const ids = [...new Set(sites.map((site) => site.siteId))];
	if (ids.length > 0) {
		const known = await db
			.selectFrom("_emdash_sites")
			.select("id")
			.where("org_id", "=", orgId)
			.where("id", "in", ids)
			.execute();
		if (known.length !== ids.length) {
			throw new MultiSiteError("NOT_FOUND", "A site doesn't belong to the organization");
		}
	}
	await db
		.deleteFrom("_emdash_org_invite_sites")
		.where("org_id", "=", orgId)
		.where("email", "=", normalized)
		.execute();
	if (sites.length === 0) return;
	const bySite = new Map(sites.map((site) => [site.siteId, site.role]));
	await db
		.insertInto("_emdash_org_invite_sites")
		.values(
			Array.from(bySite, ([siteId, role]) => ({
				org_id: orgId,
				email: normalized,
				site_id: siteId,
				role,
			})),
		)
		.execute();
}

/** Replaces the extra access a pending invitation gives. */
export async function setInviteGrants(
	db: Db,
	orgId: string,
	email: string,
	grants: readonly InviteGrant[],
): Promise<void> {
	const normalized = email.trim().toLowerCase();
	await db
		.deleteFrom("_emdash_org_invite_grants")
		.where("org_id", "=", orgId)
		.where("email", "=", normalized)
		.execute();
	const unique = new Map(grants.map((grant) => [`${grant.object}#${grant.relation}`, grant]));
	if (unique.size === 0) return;
	await db
		.insertInto("_emdash_org_invite_grants")
		.values(
			Array.from(unique.values(), (grant) => ({
				org_id: orgId,
				email: normalized,
				object: grant.object,
				relation: grant.relation,
			})),
		)
		.execute();
}

/** Forgets the extra access of an invitation: one organization's, or with `orgId` null, every one for the email. */
export async function clearInviteAccess(
	db: Db,
	orgId: string | null,
	email: string,
): Promise<void> {
	const normalized = email.trim().toLowerCase();
	let sites = db.deleteFrom("_emdash_org_invite_sites").where("email", "=", normalized);
	let grants = db.deleteFrom("_emdash_org_invite_grants").where("email", "=", normalized);
	if (orgId) {
		sites = sites.where("org_id", "=", orgId);
		grants = grants.where("org_id", "=", orgId);
	}
	await sites.execute();
	await grants.execute();
}

/** What applying an invitation's extra access did. */
export interface AppliedInviteAccess {
	sites: InviteSiteRole[];
	grants: InviteGrant[];
	/** Grants whose resource is gone or no longer valid, skipped. */
	skippedGrants: InviteGrant[];
}

/**
 * Gives a new member the site roles and extra access their invitation named.
 * Call it after the membership is written. Sites that left the organization
 * are skipped, and so is a grant whose resource no longer exists.
 */
export async function applyInviteAccess(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
	access: InviteAccess,
	invitedBy: string | null,
): Promise<AppliedInviteAccess> {
	const applied: AppliedInviteAccess = { sites: [], grants: [], skippedGrants: [] };
	if (access.sites.length > 0) {
		const inOrg = new Set(
			(
				await db
					.selectFrom("_emdash_sites")
					.select("id")
					.where("org_id", "=", orgId)
					.where(
						"id",
						"in",
						access.sites.map((site) => site.siteId),
					)
					.execute()
			).map((row) => row.id),
		);
		for (const site of access.sites) {
			if (!inOrg.has(site.siteId)) continue;
			// oxlint-disable-next-line no-await-in-loop -- a few sites per invitation
			await db
				.insertInto("_emdash_site_role_overrides")
				.values({ site_id: site.siteId, user_id: userId, role: site.role })
				.onConflict((oc) => oc.columns(["site_id", "user_id"]).doUpdateSet({ role: site.role }))
				.execute();
			applied.sites.push(site);
		}
	}
	for (const grant of access.grants) {
		const object = parseObject(grant.object);
		if (!object) {
			applied.skippedGrants.push(grant);
			continue;
		}
		try {
			// oxlint-disable-next-line no-await-in-loop -- a few grants per invitation, each checked on its own
			await writeTuple(
				db,
				{ object, relation: grant.relation, subject: { type: "user", id: userId } },
				invitedBy,
			);
			applied.grants.push(grant);
		} catch (error) {
			if (!(error instanceof MultiSiteError)) throw error;
			applied.skippedGrants.push(grant);
		}
	}
	return applied;
}
