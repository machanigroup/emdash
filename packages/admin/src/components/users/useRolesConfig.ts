import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { getRoleConfig, ROLE_ENTRIES, type RoleScope } from "./roleDefinitions.js";

const MSG_ROLE_UNKNOWN = msg`Unknown`;

export type RolesSelectRow = {
	value: number;
	label: string;
	description: string;
};

/**
 * Shared resolved role strings + descriptor rows for selects (after `i18n` is active). With a
 * `scope` of "company", Admin reads as Company admin.
 */
export function useRolesConfig(scope: RoleScope = "site"): {
	roleLabels: Record<string, string>;
	getRoleLabel: (level: number) => string;
	roles: readonly RolesSelectRow[];
} {
	const { t } = useLingui();

	const roles = React.useMemo(
		() =>
			ROLE_ENTRIES.map(({ value }) => {
				const config = getRoleConfig(value, scope);
				return { value, label: t(config.label), description: t(config.description) };
			}),
		[t, scope],
	);

	const roleLabels = React.useMemo(
		() =>
			Object.fromEntries(
				ROLE_ENTRIES.map((r) => [String(r.value), t(getRoleConfig(r.value, scope).label)]),
			),
		[t, scope],
	);

	const getRoleLabel = React.useCallback(
		(level: number) => roleLabels[String(level)] ?? t(MSG_ROLE_UNKNOWN),
		[roleLabels, t],
	);

	return { roleLabels, getRoleLabel, roles };
}
