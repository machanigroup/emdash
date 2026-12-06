import type { Kysely, Transaction } from "kysely";
import { ulid } from "ulidx";

import { MultiSiteError } from "./errors.js";
import { removeTeamTuples, type StoredTuple } from "./fga/tuples.js";
import type { ControlPlaneDatabase } from "./types.js";

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A group of an organization's members, such as Marketing or Legal. */
export interface Team {
	id: string;
	orgId: string;
	/** Unique within the organization; what an @mention of the team uses. */
	slug: string;
	name: string;
	/** Members of the team, in the order they joined it. */
	memberIds: string[];
}

function requireTeamSlug(slug: string): string {
	if (!SLUG_PATTERN.test(slug)) {
		throw new MultiSiteError("INVALID_SLUG", `Invalid slug: ${slug}`);
	}
	return slug;
}

async function slugTaken(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	slug: string,
	exceptTeamId: string | null,
): Promise<boolean> {
	let query = db
		.selectFrom("_emdash_teams")
		.select("id")
		.where("org_id", "=", orgId)
		.where("slug", "=", slug);
	if (exceptTeamId) query = query.where("id", "!=", exceptTeamId);
	return (await query.executeTakeFirst()) !== undefined;
}

/** An organization's teams with their members, ordered by name. */
export async function listOrgTeams(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
): Promise<Team[]> {
	const [teams, members] = await Promise.all([
		db
			.selectFrom("_emdash_teams")
			.select(["id", "org_id", "slug", "name"])
			.where("org_id", "=", orgId)
			.orderBy("name")
			.orderBy("id")
			.execute(),
		db
			.selectFrom("_emdash_team_members as tm")
			.innerJoin("_emdash_teams as t", "t.id", "tm.team_id")
			.select(["tm.team_id", "tm.user_id"])
			.where("t.org_id", "=", orgId)
			.orderBy("tm.created_at")
			.orderBy("tm.user_id")
			.execute(),
	]);
	return teams.map((team) => ({
		id: team.id,
		orgId: team.org_id,
		slug: team.slug,
		name: team.name,
		memberIds: members.filter((row) => row.team_id === team.id).map((row) => row.user_id),
	}));
}

/** One team with its members, or null when it doesn't exist. */
export async function getTeam(
	db: Kysely<ControlPlaneDatabase>,
	teamId: string,
): Promise<Team | null> {
	const team = await db
		.selectFrom("_emdash_teams")
		.select(["id", "org_id", "slug", "name"])
		.where("id", "=", teamId)
		.executeTakeFirst();
	if (!team) return null;
	return {
		id: team.id,
		orgId: team.org_id,
		slug: team.slug,
		name: team.name,
		memberIds: await teamMemberIds(db, teamId),
	};
}

/** The people in a team, in the order they joined it. */
export async function teamMemberIds(
	db: Kysely<ControlPlaneDatabase>,
	teamId: string,
): Promise<string[]> {
	const rows = await db
		.selectFrom("_emdash_team_members")
		.select("user_id")
		.where("team_id", "=", teamId)
		.orderBy("created_at")
		.orderBy("user_id")
		.execute();
	return rows.map((row) => row.user_id);
}

/** The teams of an organization that `userId` is in, ordered by name. */
export async function teamsForUser(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
): Promise<Array<Omit<Team, "memberIds">>> {
	const rows = await db
		.selectFrom("_emdash_team_members as tm")
		.innerJoin("_emdash_teams as t", "t.id", "tm.team_id")
		.select(["t.id", "t.org_id", "t.slug", "t.name"])
		.where("t.org_id", "=", orgId)
		.where("tm.user_id", "=", userId)
		.orderBy("t.name")
		.orderBy("t.id")
		.execute();
	return rows.map((row) => ({ id: row.id, orgId: row.org_id, slug: row.slug, name: row.name }));
}

export async function createTeam(
	db: Kysely<ControlPlaneDatabase>,
	input: { orgId: string; slug: string; name: string },
): Promise<Team> {
	const slug = requireTeamSlug(input.slug);
	if (await slugTaken(db, input.orgId, slug, null)) {
		throw new MultiSiteError("SLUG_TAKEN", "The organization already has a team with this slug");
	}
	const team = { id: ulid(), org_id: input.orgId, slug, name: input.name };
	await db.insertInto("_emdash_teams").values(team).execute();
	return { id: team.id, orgId: team.org_id, slug, name: team.name, memberIds: [] };
}

/** Renames a team, or changes its slug. */
export async function updateTeam(
	db: Kysely<ControlPlaneDatabase>,
	teamId: string,
	input: { name?: string; slug?: string },
): Promise<void> {
	const team = await db
		.selectFrom("_emdash_teams")
		.select("org_id")
		.where("id", "=", teamId)
		.executeTakeFirst();
	if (!team) throw new MultiSiteError("NOT_FOUND", `Team not found: ${teamId}`);
	const slug = input.slug === undefined ? undefined : requireTeamSlug(input.slug);
	if (slug !== undefined && (await slugTaken(db, team.org_id, slug, teamId))) {
		throw new MultiSiteError("SLUG_TAKEN", "The organization already has a team with this slug");
	}
	await db
		.updateTable("_emdash_teams")
		.set({
			...(input.name !== undefined ? { name: input.name } : {}),
			...(slug !== undefined ? { slug } : {}),
			updated_at: new Date().toISOString(),
		})
		.where("id", "=", teamId)
		.execute();
}

/**
 * Deletes a team, its memberships, the invitations' places in it, and the
 * resource grants given to it. Returns the grants removed. `onGrantsRemoved`
 * runs in the same transaction, so a failure there keeps the team.
 */
export async function deleteTeam(
	db: Kysely<ControlPlaneDatabase>,
	teamId: string,
	onGrantsRemoved?: (
		trx: Transaction<ControlPlaneDatabase>,
		grants: StoredTuple[],
	) => Promise<void>,
): Promise<StoredTuple[]> {
	return db.transaction().execute(async (trx) => {
		await trx.deleteFrom("_emdash_org_invite_teams").where("team_id", "=", teamId).execute();
		await trx.deleteFrom("_emdash_team_members").where("team_id", "=", teamId).execute();
		const grants = await removeTeamTuples(trx, teamId);
		await trx.deleteFrom("_emdash_teams").where("id", "=", teamId).execute();
		await onGrantsRemoved?.(trx, grants);
		return grants;
	});
}

/**
 * Adds a member of the team's organization to the team. Returns false when
 * they were already in it.
 */
export async function addTeamMember(
	db: Kysely<ControlPlaneDatabase>,
	teamId: string,
	userId: string,
): Promise<boolean> {
	const row = await db
		.selectFrom("_emdash_teams as t")
		.leftJoin("_emdash_org_members as m", (join) =>
			join.onRef("m.org_id", "=", "t.org_id").on("m.user_id", "=", userId),
		)
		.leftJoin("_emdash_team_members as tm", (join) =>
			join.onRef("tm.team_id", "=", "t.id").on("tm.user_id", "=", userId),
		)
		.select(["t.id", "m.user_id as member", "tm.user_id as in_team"])
		.where("t.id", "=", teamId)
		.executeTakeFirst();
	if (!row) throw new MultiSiteError("NOT_FOUND", `Team not found: ${teamId}`);
	if (!row.member) {
		throw new MultiSiteError("NOT_A_MEMBER", "Only members of the organization can join its teams");
	}
	if (row.in_team) return false;
	await db
		.insertInto("_emdash_team_members")
		.values({ team_id: teamId, user_id: userId })
		.onConflict((oc) => oc.columns(["team_id", "user_id"]).doNothing())
		.execute();
	return true;
}

/** Takes someone out of a team. Returns false when they weren't in it. */
export async function removeTeamMember(
	db: Kysely<ControlPlaneDatabase>,
	teamId: string,
	userId: string,
): Promise<boolean> {
	const result = await db
		.deleteFrom("_emdash_team_members")
		.where("team_id", "=", teamId)
		.where("user_id", "=", userId)
		.executeTakeFirst();
	return result.numDeletedRows > 0n;
}

/**
 * The given team ids without duplicates, after checking that every one is a
 * team of the organization.
 */
export async function requireOrgTeams(
	db: Kysely<ControlPlaneDatabase>,
	orgId: string,
	teamIds: readonly string[],
): Promise<string[]> {
	const unique = [...new Set(teamIds)];
	if (unique.length === 0) return [];
	const found = await db
		.selectFrom("_emdash_teams")
		.select("id")
		.where("org_id", "=", orgId)
		.where("id", "in", unique)
		.execute();
	if (found.length !== unique.length) {
		throw new MultiSiteError("UNKNOWN_TEAM", "The organization has no such team");
	}
	return unique;
}

/** Takes a person out of every team of an organization, when they leave it. */
export async function removeFromOrgTeams(
	trx: Transaction<ControlPlaneDatabase> | Kysely<ControlPlaneDatabase>,
	orgId: string,
	userId: string,
): Promise<void> {
	await trx
		.deleteFrom("_emdash_team_members")
		.where("user_id", "=", userId)
		.where(
			"team_id",
			"in",
			trx.selectFrom("_emdash_teams").select("id").where("org_id", "=", orgId),
		)
		.execute();
}
