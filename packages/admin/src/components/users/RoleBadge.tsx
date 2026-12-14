import { Badge, DropdownMenu } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { CaretDown } from "@phosphor-icons/react";
import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";
import { getRoleConfig, ROLE_ENTRIES, type RoleScope } from "./roleDefinitions.js";

export type { RoleLevelConfig, RoleScope } from "./roleDefinitions.js";

type BadgeVariant = ComponentProps<typeof Badge>["variant"];

export interface RoleBadgeProps {
	role: number;
	/** Where the role applies: Admin reads as Site admin, Company admin or Group admin. */
	scope?: RoleScope;
	size?: "sm" | "md";
	showDescription?: boolean;
	className?: string;
}

/**
 * Maps a role's semantic color name to a Kumo Badge token variant, so
 * light/dark theming comes from tokens rather than hard-coded palette classes.
 */
const ROLE_VARIANTS: Record<string, BadgeVariant> = {
	gray: "neutral",
	blue: "blue",
	green: "green",
	purple: "purple",
	red: "red",
	inverted: "primary",
};

const SIZE_CLASSES = {
	sm: "text-xs",
	md: "px-2.5 py-1 text-sm",
};

/**
 * Role badge component built on Kumo Badge semantic variants.
 */
export function RoleBadge({
	role,
	scope = "site",
	size = "sm",
	showDescription = false,
	className,
}: RoleBadgeProps) {
	const { t } = useLingui();
	const config = getRoleConfig(role, scope);

	return (
		<span title={showDescription ? undefined : t(config.description)}>
			<Badge
				variant={ROLE_VARIANTS[config.color] ?? "neutral"}
				className={cn(SIZE_CLASSES[size], className)}
			>
				{t(config.label)}
				{showDescription && <span className="ms-1 opacity-75">- {t(config.description)}</span>}
			</Badge>
		</span>
	);
}

export interface RoleBadgeMenuProps {
	role: number;
	scope?: Exclude<RoleScope, "group">;
	/** The menu button's accessible name, such as "Role of Priya Raman". */
	label: string;
	onChange: (role: number) => void;
	disabled?: boolean;
}

/** A role badge that opens a menu of the roles, to change the role in place. */
export function RoleBadgeMenu({
	role,
	scope = "site",
	label,
	onChange,
	disabled,
}: RoleBadgeMenuProps) {
	const { t } = useLingui();
	const config = getRoleConfig(role, scope);
	return (
		<DropdownMenu>
			<DropdownMenu.Trigger
				disabled={disabled}
				render={
					<button
						type="button"
						aria-label={label}
						className="inline-flex cursor-pointer items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand disabled:cursor-default disabled:opacity-60 pointer-coarse:min-h-10"
					>
						<Badge variant={ROLE_VARIANTS[config.color] ?? "neutral"} className="text-xs">
							{t(config.label)}
							<CaretDown aria-hidden="true" size={10} weight="bold" />
						</Badge>
					</button>
				}
			/>
			<DropdownMenu.Content align="start">
				<DropdownMenu.RadioGroup
					value={String(role)}
					onValueChange={(value) => {
						const next = Number(value);
						if (next !== role) onChange(next);
					}}
				>
					{ROLE_ENTRIES.map((entry) => {
						const option = getRoleConfig(entry.value, scope);
						return (
							<DropdownMenu.RadioItem key={entry.value} value={String(entry.value)}>
								<span className="grid">
									<span>{t(option.label)}</span>
									<span className="text-xs text-kumo-subtle">{t(option.description)}</span>
								</span>
							</DropdownMenu.RadioItem>
						);
					})}
				</DropdownMenu.RadioGroup>
			</DropdownMenu.Content>
		</DropdownMenu>
	);
}
