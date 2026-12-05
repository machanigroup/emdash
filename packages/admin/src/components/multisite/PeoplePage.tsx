/**
 * Everyone with access to a multi-site deployment: their organizations and
 * roles, last sign-in, and active sessions. Deployment Admins see everyone
 * and can sign a person out everywhere; organization Admins see the members
 * of the organizations they administer.
 */

import { Badge, Banner, Button, Input, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import { endPersonSessions, fetchPeople, type PersonSummary } from "../../lib/api";
import { formatRelativeTime } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { SettingRow, SettingsFrame, SettingsSection } from "../settings/SettingsLayout.js";
import { useRolesConfig } from "../users/useRolesConfig.js";

const ROLE_ADMIN = 50;

export function PeoplePage() {
	const { t, i18n } = useLingui();
	const { getRoleLabel } = useRolesConfig();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [search, setSearch] = React.useState("");
	const [submitted, setSubmitted] = React.useState("");
	const [signingOut, setSigningOut] = React.useState<PersonSummary | null>(null);

	const query = useInfiniteQuery({
		queryKey: ["multisite", "people", submitted],
		queryFn: ({ pageParam }) => fetchPeople({ cursor: pageParam, search: submitted || undefined }),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor,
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
	const description = t`Everyone who can sign in to this admin, the organizations they belong to, and their roles.`;
	const people = query.data?.pages.flatMap((page) => page.items) ?? [];
	const signingOutName = signingOut?.name || signingOut?.email || "";
	const canManageSessions = query.data?.pages[0]?.canManageSessions ?? false;

	return (
		<SettingsFrame title={title} description={description}>
			<form
				role="search"
				className="mb-6 flex items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					setSubmitted(search.trim());
				}}
			>
				<div className="min-w-0 flex-1">
					<Input
						label={t`Search people`}
						placeholder={t`Name or email`}
						value={search}
						onChange={(event) => setSearch(event.target.value)}
					/>
				</div>
				<Button type="submit" variant="secondary">
					{t`Search`}
				</Button>
			</form>

			{query.isLoading ? (
				<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
					<Loader size="sm" />
					<span>{t`Loading...`}</span>
				</div>
			) : query.error ? (
				<Banner
					variant="error"
					title={t`Failed to load people`}
					description={query.error instanceof Error ? query.error.message : undefined}
					role="alert"
				/>
			) : (
				<SettingsSection title={plural(people.length, { one: "# person", other: "# people" })}>
					{people.length === 0 ? (
						<SettingRow className="py-8 text-center text-sm text-kumo-subtle">
							{t`No one matches.`}
						</SettingRow>
					) : (
						people.map((person) => (
							<SettingRow key={person.userId} className="@container">
								<div className="flex flex-col gap-3 @md:flex-row @md:items-start @md:justify-between">
									<div className="grid min-w-0 gap-1">
										<div className="flex flex-wrap items-center gap-2">
											<span className="truncate text-sm font-medium">
												{person.name || <bdi dir="ltr">{person.email}</bdi>}
											</span>
											{person.deploymentRole >= ROLE_ADMIN && (
												<Badge variant="primary">{t`Deployment Admin`}</Badge>
											)}
											{person.disabled && <Badge variant="destructive">{t`Disabled`}</Badge>}
										</div>
										{person.name && (
											<div className="truncate text-sm text-kumo-subtle">
												<bdi dir="ltr">{person.email}</bdi>
											</div>
										)}
										<ul className="grid min-w-0 gap-1.5" aria-label={t`Organizations`}>
											{person.organizations.length === 0 ? (
												<li className="text-sm text-kumo-subtle">{t`No organization`}</li>
											) : (
												person.organizations.map((org) => (
													<li key={org.orgId} className="min-w-0 text-sm wrap-anywhere">
														<Link
															to="/organizations/$orgId"
															params={{ orgId: org.orgId }}
															className="me-2 hover:underline"
														>
															{org.orgName}
														</Link>
														<Badge variant="neutral">{getRoleLabel(org.role)}</Badge>
														{org.siteRoles.map((siteRole) => (
															<span
																key={siteRole.siteId}
																className="block text-xs text-kumo-subtle"
															>
																{t`${siteRole.siteName}: ${getRoleLabel(siteRole.role)}`}
															</span>
														))}
													</li>
												))
											)}
										</ul>
										<div className="text-sm text-kumo-subtle">
											{person.lastLoginAt
												? t`Last signed in ${formatRelativeTime(person.lastLoginAt, i18n.locale)}`
												: t`Never signed in`}
											{" · "}
											{plural(person.activeSessions, {
												one: "# active session",
												other: "# active sessions",
											})}
										</div>
									</div>
									{canManageSessions && person.activeSessions > 0 && (
										<Button variant="secondary" size="sm" onClick={() => setSigningOut(person)}>
											{t`Sign out everywhere`}
										</Button>
									)}
								</div>
							</SettingRow>
						))
					)}
				</SettingsSection>
			)}

			{query.hasNextPage && (
				<div className="flex justify-center">
					<Button
						variant="secondary"
						disabled={query.isFetchingNextPage}
						onClick={() => void query.fetchNextPage()}
					>
						{query.isFetchingNextPage ? t`Loading...` : t`Load more`}
					</Button>
				</div>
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
