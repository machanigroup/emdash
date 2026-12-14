import { Role } from "@emdash-cms/auth";
import { describe, expect, it } from "vitest";

import {
	companyRoleKey,
	GRANTABLE_ROLE_KEYS,
	ROLE_CATALOGUE,
	ROLE_KEYS,
	roleLevelFor,
	siteRoleKey,
} from "../../../src/multisite/role-catalogue.js";

describe("role catalogue", () => {
	it("lists every role key once, in order", () => {
		expect(ROLE_CATALOGUE.map((role) => role.key)).toEqual([...ROLE_KEYS]);
	});

	it("maps each plain role onto exactly one EmDash role", () => {
		expect(Object.fromEntries(ROLE_CATALOGUE.map((role) => [role.key, role.emdashRole]))).toEqual({
			viewer: Role.SUBSCRIBER,
			contributor: Role.CONTRIBUTOR,
			author: Role.AUTHOR,
			editor: Role.EDITOR,
			site_admin: Role.ADMIN,
			company_admin: Role.ADMIN,
			group_admin: Role.ADMIN,
		});
	});

	it("never lets Group admin be given", () => {
		expect(ROLE_CATALOGUE.filter((role) => role.grantable).map((role) => role.key)).toEqual([
			...GRANTABLE_ROLE_KEYS,
		]);
		expect(GRANTABLE_ROLE_KEYS).not.toContain("group_admin");
	});

	it("sets Site admin only on a site and Company admin only on the company", () => {
		const scopes = (key: string) => ROLE_CATALOGUE.find((role) => role.key === key)?.scopes;
		expect(scopes("site_admin")).toEqual(["site"]);
		expect(scopes("company_admin")).toEqual(["company"]);
	});

	it("round-trips levels and keys", () => {
		for (const key of GRANTABLE_ROLE_KEYS) {
			const level = roleLevelFor(key);
			expect(key === "company_admin" ? companyRoleKey(level) : siteRoleKey(level)).toBe(key);
		}
		expect(companyRoleKey(Role.ADMIN)).toBe("company_admin");
		expect(siteRoleKey(Role.ADMIN)).toBe("site_admin");
	});
});
