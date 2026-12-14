/**
 * Everyone with access to a multi-site deployment: their organizations and
 * roles, last sign-in, and active sessions. Group admins see everyone
 * and can sign a person out everywhere; organization Admins see the members
 * of the organizations they administer.
 */

import { Badge, Button, useKumoToastManager } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import { endPersonSessions, fetchPeople, type PersonSummary } from "../../lib/api";
import { retryUnlessTimeout, timeoutSignal } from "../../lib/api/query-timeout.js";
import { cursorQuery, useCursorPages, useListUrlState } from "../../lib/list-url-state.js";
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { DetailsPanel } from "../DetailsPanel.js";
import { LoadError } from "../LoadError.js";
import { PagedDataTable, PagedTableSearch, type PagedColumn } from "../PagedDataTable.js";
import { SettingsFrame } from "../settings/SettingsLayout.js";
import { RoleBadge } from "../users/RoleBadge.js";
import { getRoleConfig } from "../users/roleDefinitions.js";
import { useRolesConfig } from "../users/useRolesConfig.js";

const ROLE_ADMIN = 50;

function personLabel(person: PersonSummary) {
	return person.name || person.email;
}

export function PeoplePage() {
	const { t, i18n } = useLingui();
	const { getRoleLabel } = useRolesConfig("company");
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const state = useListUrlState();
	const submitted = state.get("q");
	const [signingOut, setSigningOut] = React.useState<PersonSummary | null>(null);
	const openId = state.get("person");

	const { cursor, limit } = cursorQuery(state);
	const query = useQuery({
		queryKey: ["multisite", "people", submitted, cursor, limit],
		queryFn: ({ signal }) =>
			fetchPeople(
				{ cursor, limit, search: submitted || undefined },
				{ signal: timeoutSignal(signal) },
			),
		placeholderData: keepPreviousData,
		retry: retryUnlessTimeout,
	});
	const people = query.data?.items ?? [];
	const pagination = useCursorPages({
		state,
		listKey: `people|${submitted}`,
		nextCursor: query.data?.nextCursor,
		shown: people.length,
	});

	const signOutMutation = useMutation({
		mutationFn: (userId: string) => endPersonSessions(userId),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["multisite", "people"] });
			setSigningOut(null);
			toastManager.add({ title: t`Signed out everywhere`, variant: "success", timeout: 3000 });
		},
	});

	const title = t`People`;
	const description = t`Everyone who can sign in to this admin, the companies they belong to, and their roles.`;
	const signingOutName = signingOut ? personLabel(signingOut) : "";
	const canManageSessions = query.data?.canManageSessions ?? false;
	const open = openId ? people.find((person) => person.userId === openId) : undefined;
	const lastSignIn = (person: PersonSummary) =>
		person.lastLoginAt
			? t`Last signed in ${formatRelativeTime(person.lastLoginAt, i18n.locale)}`
			: t`Never signed in`;

	const columns: PagedColumn<PersonSummary>[] = [
		{
			key: "person",
			label: t`Person`,
			render: (person) => (
				<span className="flex min-w-0 items-center gap-2">
					<span className="truncate">{person.name || <bdi dir="ltr">{person.email}</bdi>}</span>
					{person.disabled && <Badge variant="destructive">{t`Disabled`}</Badge>}
				</span>
			),
			title: personLabel,
		},
		{
			key: "email",
			label: t`Email`,
			render: (person) => <bdi dir="ltr">{person.email}</bdi>,
			title: (person) => person.email,
			hideable: true,
		},
		{
			key: "role",
			label: t`Role`,
			width: "10rem",
			render: (person) => {
				if (person.deploymentRole >= ROLE_ADMIN)
					return <RoleBadge scope="group" role={ROLE_ADMIN} />;
				const top = Math.max(0, ...person.organizations.map((org) => org.role));
				return top > 0 ? (
					<RoleBadge scope="company" role={top} />
				) : (
					<span className="text-kumo-subtle">{t`No access`}</span>
				);
			},
			title: (person) =>
				person.deploymentRole >= ROLE_ADMIN
					? t`Group admin`
					: person.organizations
							.map((org) => t`${org.orgName}: ${getRoleLabel(org.role)}`)
							.join(", "),
		},
		{
			key: "organizations",
			label: t`Companies`,
			render: (person) =>
				person.organizations.length === 0 ? (
					<span className="text-kumo-subtle">{t`No company`}</span>
				) : (
					person.organizations.map((org) => org.orgName).join(", ")
				),
			title: (person) => person.organizations.map((org) => org.orgName).join(", "),
			hideable: true,
		},
		{
			key: "lastLogin",
			label: t`Last sign-in`,
			width: "9rem",
			render: (person) =>
				person.lastLoginAt ? (
					formatDate(person.lastLoginAt, i18n.locale, { dateStyle: "medium" })
				) : (
					<span className="text-kumo-subtle">{t`Never`}</span>
				),
			hideable: true,
		},
		{
			key: "sessions",
			label: t`Sessions`,
			width: "6rem",
			align: "end",
			render: (person) => i18n.number(person.activeSessions),
			hideable: true,
		},
	];

	return (
		<SettingsFrame title={title} description={description}>
			{query.error ? (
				<LoadError
					title={t`Failed to load people`}
					error={query.error}
					onRetry={() => void query.refetch()}
					retrying={query.isFetching}
				/>
			) : (
				<PagedDataTable
					fill
					label={title}
					columns={columns}
					rows={people}
					rowKey={(person) => person.userId}
					loading={query.isFetching}
					preferencesKey="people"
					selectedKey={open?.userId ?? null}
					onRowOpen={(person) => state.set({ person: person.userId })}
					openLabel={(person) => t`Show ${personLabel(person)}`}
					empty={t`No one matches.`}
					pagination={pagination}
					toolbar={
						<PagedTableSearch
							value={submitted}
							onSearch={(q) => state.set({ q, cursor: null })}
							aria-label={t`Search people`}
							placeholder={t`Name or email`}
						/>
					}
				/>
			)}

			{open && (
				<DetailsPanel title={personLabel(open)} onClose={() => state.set({ person: null })}>
					<dl className="grid gap-4 text-sm">
						<div className="grid gap-1">
							<dt className="text-kumo-subtle">{t`Email`}</dt>
							<dd className="wrap-anywhere">
								<bdi dir="ltr">{open.email}</bdi>
							</dd>
						</div>
						{(open.deploymentRole >= ROLE_ADMIN || open.disabled) && (
							<div className="flex flex-wrap gap-2">
								{open.deploymentRole >= ROLE_ADMIN && <RoleBadge scope="group" role={ROLE_ADMIN} />}
								{open.disabled && <Badge variant="destructive">{t`Disabled`}</Badge>}
							</div>
						)}
						<div className="grid gap-1">
							<dt className="text-kumo-subtle">{t`Companies`}</dt>
							<dd>
								<ul className="grid min-w-0 gap-1.5" aria-label={t`Companies`}>
									{open.organizations.length === 0 ? (
										<li className="text-kumo-subtle">{t`No company`}</li>
									) : (
										open.organizations.map((org) => (
											<li key={org.orgId} className="min-w-0 wrap-anywhere">
												<Link
													to="/organizations/$orgId"
													params={{ orgId: org.orgId }}
													className="me-2 hover:underline"
												>
													{org.orgName}
												</Link>
												<RoleBadge scope="company" role={org.role} />
												{org.siteRoles.map((siteRole) => (
													<span key={siteRole.siteId} className="block text-xs text-kumo-subtle">
														{siteRole.role === 0
															? t`${siteRole.siteName}: No access`
															: t`${siteRole.siteName}: ${t(getRoleConfig(siteRole.role).label)}`}
													</span>
												))}
											</li>
										))
									)}
								</ul>
							</dd>
						</div>
						<div className="grid gap-1">
							<dt className="text-kumo-subtle">{t`Sign-in`}</dt>
							<dd>
								{lastSignIn(open)}
								{" · "}
								{plural(open.activeSessions, {
									one: "# active session",
									other: "# active sessions",
								})}
							</dd>
						</div>
					</dl>
					{canManageSessions && open.activeSessions > 0 && (
						<Button
							className="mt-6"
							variant="secondary"
							onClick={() => {
								state.set({ person: null });
								setSigningOut(open);
							}}
						>
							{t`Sign out everywhere`}
						</Button>
					)}
				</DetailsPanel>
			)}

			<ConfirmDialog
				open={signingOut !== null}
				onClose={() => {
					setSigningOut(null);
					signOutMutation.reset();
				}}
				title={t`Sign out everywhere?`}
				description={t`${signingOutName} will be signed out of the admin and every site address. They can sign in again if they still have access.`}
				confirmLabel={t`Sign out everywhere`}
				pendingLabel={t`Signing out...`}
				isPending={signOutMutation.isPending}
				error={signOutMutation.error}
				onConfirm={() => signingOut && signOutMutation.mutate(signingOut.userId)}
			/>
		</SettingsFrame>
	);
}

export default PeoplePage;
