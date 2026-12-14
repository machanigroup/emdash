import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
	getInviteAccess,
	setInviteGrants,
	setInviteSites,
} from "../../../src/multisite/invite-access.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import {
	acceptOrgInvites,
	cancelOrgInvite,
	createOrganization,
	createSite,
	inviteToOrg,
} from "../../../src/multisite/repository.js";
import { resolveEffectiveRole } from "../../../src/multisite/roles.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

describeEachDialect("pending access on invitations", (dialect) => {
	let db: DialectTestContext;
	let cp: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let siteA: string;
	let siteB: string;

	beforeEach(async () => {
		db = await setupForDialect(dialect);
		cp = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(cp);
		orgId = (await createOrganization(cp, { slug: "acme", name: "Acme" })).id;
		siteA = (
			await createSite(cp, { orgId, slug: "a", name: "A", databaseRef: "default", hostnames: [] })
		).id;
		siteB = (
			await createSite(cp, { orgId, slug: "b", name: "B", databaseRef: "default", hostnames: [] })
		).id;
	});

	afterEach(async () => {
		await teardownForDialect(db);
	});

	it("applies site roles and extra access when the invitation becomes a membership", async () => {
		await inviteToOrg(cp, {
			orgId,
			email: "Kavya@Example.com",
			role: Role.AUTHOR,
			invitedBy: null,
		});
		await setInviteSites(cp, orgId, "kavya@example.com", [{ siteId: siteB, role: Role.ADMIN }]);
		await setInviteGrants(cp, orgId, "kavya@example.com", [
			{ object: `collection:${siteA}/posts`, relation: "editor" },
		]);
		expect(await getInviteAccess(cp, orgId, "KAVYA@example.com")).toEqual({
			sites: [{ siteId: siteB, role: Role.ADMIN }],
			grants: [{ object: `collection:${siteA}/posts`, relation: "editor" }],
		});

		let accepted: unknown;
		expect(
			await acceptOrgInvites(cp, "user-kavya", "kavya@example.com", {
				onAccepted: async (invites) => {
					accepted = invites;
				},
			}),
		).toBe(1);

		expect(await resolveEffectiveRole(cp, siteA, "user-kavya")).toBe(Role.AUTHOR);
		expect(await resolveEffectiveRole(cp, siteB, "user-kavya")).toBe(Role.ADMIN);
		const tuples = await cp
			.selectFrom("_emdash_fga_tuples")
			.select(["object_id", "relation", "subject_id"])
			.execute();
		expect(tuples.map((row) => [row.object_id, row.relation, row.subject_id])).toEqual([
			[`${siteA}/posts`, "editor", "user-kavya"],
		]);
		expect(accepted).toMatchObject([
			{ orgId, access: { sites: [{ siteId: siteB }], grants: [{ relation: "editor" }] } },
		]);
		expect(await getInviteAccess(cp, orgId, "kavya@example.com")).toEqual({
			sites: [],
			grants: [],
		});
	});

	it("refuses a site from another organization", async () => {
		const other = (await createOrganization(cp, { slug: "other", name: "Other" })).id;
		const foreign = (
			await createSite(cp, {
				orgId: other,
				slug: "f",
				name: "F",
				databaseRef: "default",
				hostnames: [],
			})
		).id;
		await inviteToOrg(cp, { orgId, email: "a@example.com", role: Role.AUTHOR, invitedBy: null });
		await expect(
			setInviteSites(cp, orgId, "a@example.com", [{ siteId: foreign, role: Role.EDITOR }]),
		).rejects.toThrow();
	});

	it("skips a grant whose resource is gone, and still makes the membership", async () => {
		await inviteToOrg(cp, { orgId, email: "a@example.com", role: Role.EDITOR, invitedBy: null });
		await setInviteGrants(cp, orgId, "a@example.com", [
			{ object: "collection:no-such-site/posts", relation: "editor" },
		]);
		let accepted: Array<{ access: { skippedGrants: unknown[] } }> = [];
		await acceptOrgInvites(cp, "user-a", "a@example.com", {
			onAccepted: async (invites) => {
				accepted = invites;
			},
		});
		expect(await resolveEffectiveRole(cp, siteA, "user-a")).toBe(Role.EDITOR);
		expect(accepted[0]?.access.skippedGrants).toHaveLength(1);
	});

	it("keeps an existing member's access as it is", async () => {
		await cp
			.insertInto("_emdash_org_members")
			.values({ org_id: orgId, user_id: "user-a", role: Role.EDITOR })
			.execute();
		await inviteToOrg(cp, { orgId, email: "a@example.com", role: Role.AUTHOR, invitedBy: null });
		await setInviteSites(cp, orgId, "a@example.com", [{ siteId: siteA, role: Role.ADMIN }]);
		await acceptOrgInvites(cp, "user-a", "a@example.com");
		expect(await resolveEffectiveRole(cp, siteA, "user-a")).toBe(Role.EDITOR);
	});

	it("forgets the pending access when the invitation is cancelled", async () => {
		await inviteToOrg(cp, { orgId, email: "a@example.com", role: Role.AUTHOR, invitedBy: null });
		await setInviteSites(cp, orgId, "a@example.com", [{ siteId: siteA, role: Role.ADMIN }]);
		expect(await cancelOrgInvite(cp, orgId, "a@example.com")).toBe(true);
		expect(await getInviteAccess(cp, orgId, "a@example.com")).toEqual({ sites: [], grants: [] });
	});
});
