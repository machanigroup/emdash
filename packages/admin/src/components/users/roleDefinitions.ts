import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export type RoleLevelConfig = {
	label: MessageDescriptor;
	description: MessageDescriptor;
	color: string;
};

/**
 * Canonical role levels for admin UI (badge colors, selects, labels).
 * Allowed Domains UI only offers default roles up to Editor (40), not Admin (50).
 */
export const ROLE_ENTRIES = [
	{
		value: 10,
		color: "gray",
		label: msg`Viewer`,
		description: msg`Can view content`,
	},
	{
		value: 20,
		color: "blue",
		label: msg`Contributor`,
		description: msg`Can create content`,
	},
	{
		value: 30,
		color: "green",
		label: msg`Author`,
		description: msg`Can publish own content`,
	},
	{
		value: 40,
		color: "purple",
		label: msg`Editor`,
		description: msg`Can manage all content`,
	},
	{
		value: 50,
		color: "red",
		label: msg`Site admin`,
		description: msg`Full access to the site, including its settings and people`,
	},
] as const satisfies readonly {
	value: number;
	color: string;
	label: MessageDescriptor;
	description: MessageDescriptor;
}[];

const ROLE_CONFIG: Record<number, RoleLevelConfig> = Object.fromEntries(
	ROLE_ENTRIES.map((e) => [
		e.value,
		{ label: e.label, description: e.description, color: e.color },
	]),
);

function unknownRoleConfig(role: number): RoleLevelConfig {
	return {
		label: msg`Role ${role}`,
		description: msg`Unknown role`,
		color: "gray",
	};
}

/**
 * Where a role applies. The same EmDash role reads as a site role, as a role across a company's
 * sites, or, for the deployment's admins, as Group admin.
 */
export type RoleScope = "site" | "company" | "group";

const COMPANY_ADMIN: RoleLevelConfig = {
	label: msg`Company admin`,
	description: msg`Full access to every site of the company, including its people`,
	color: "red",
};

const GROUP_ADMIN: RoleLevelConfig = {
	label: msg`Group admin`,
	description: msg`Full access to every company and site of the group`,
	color: "inverted",
};

/** Badge / display config for a numeric role level */
export function getRoleConfig(role: number, scope: RoleScope = "site"): RoleLevelConfig {
	if (role >= 50 && scope === "group") return GROUP_ADMIN;
	if (role >= 50 && scope === "company") return COMPANY_ADMIN;
	return ROLE_CONFIG[role] ?? unknownRoleConfig(role);
}
