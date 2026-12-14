/**
 * Users management page
 *
 * Admin-only route for managing users, roles, and invites.
 */

import { Banner, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Trans } from "@lingui/react/macro";
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { RouterLinkButton } from "../components/RouterLinkButton.js";
import {
	UserList,
	UserListSkeleton,
	UserDetail,
	InviteUserModal,
	SitePermissionsPanel,
	useRolesConfig,
	CompanyUsers,
	InvitePeopleDialog,
} from "../components/users";
import {
	fetchUsers,
	fetchUser,
	updateUser,
	sendRecoveryLink,
	disableUser,
	enableUser,
	inviteUser,
	fetchManifest,
	fetchOrganization,
	type UpdateUserInput,
} from "../lib/api";
import { useSingleFlight } from "../lib/dialog-form.js";
import { useListUrlState } from "../lib/list-url-state.js";

/**
 * Debounce hook for search input
 */
function useDebounce<T>(value: T, delay: number): T {
	const [debouncedValue, setDebouncedValue] = React.useState(value);

	React.useEffect(() => {
		const timer = setTimeout(setDebouncedValue, delay, value);
		return () => clearTimeout(timer);
	}, [value, delay]);

	return debouncedValue;
}

/** Points a site's Users page at the organization that manages its people. */
function OrganizationManagedNotice({ orgId }: { orgId: string | null }) {
	const { t } = useLingui();
	return (
		<Banner
			variant="secondary"
			title={t`People are managed by the company`}
			description={t`Everyone in this site's company can work on it with their company role. Open a person to change their permissions on this site. Add or remove people on the company's page.`}
			action={
				orgId ? (
					<RouterLinkButton
						to="/organizations/$orgId"
						params={{ orgId }}
						variant="secondary"
						size="sm"
					>
						{t`Manage members`}
					</RouterLinkButton>
				) : undefined
			}
		/>
	);
}

export function UsersPage() {
	const { t } = useLingui();
	const { getRoleLabel } = useRolesConfig();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();

	// State
	const [searchQuery, setSearchQuery] = React.useState("");
	const [roleFilter, setRoleFilter] = React.useState<number | undefined>();
	const [permissionsUserId, setPermissionsUserId] = React.useState<string | null>(null);
	const [selectedUserId, setSelectedUserId] = React.useState<string | null>(null);
	const [isDetailOpen, setIsDetailOpen] = React.useState(false);
	const [isInviteOpen, setIsInviteOpen] = React.useState(false);
	const [showDisableConfirm, setShowDisableConfirm] = React.useState(false);
	const [showDemoteConfirm, setShowDemoteConfirm] = React.useState(false);
	const [pendingSaveData, setPendingSaveData] = React.useState<UpdateUserInput | null>(null);
	const [inviteUrl, setInviteUrl] = React.useState<string | null>(null);

	// Debounced search
	const debouncedSearch = useDebounce(searchQuery, 300);

	// Queries
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const siteOrgId = manifest?.multiSite?.siteId ? (manifest.multiSite.orgId ?? null) : null;
	const siteOrg = useQuery({
		queryKey: ["multisite", "org", siteOrgId],
		queryFn: () => fetchOrganization(siteOrgId!),
		enabled: siteOrgId !== null,
	});
	const [invitingToSite, setInvitingToSite] = React.useState(false);
	// Links from the organization page name the company to show.
	const urlOrgId = useListUrlState().get("org") ?? null;

	const usersQuery = useInfiniteQuery({
		queryKey: ["users", debouncedSearch, roleFilter],
		queryFn: ({ pageParam }) =>
			fetchUsers({
				search: debouncedSearch || undefined,
				role: roleFilter,
				cursor: pageParam,
			}),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (lastPage) => lastPage.nextCursor,
	});

	const userDetailQuery = useQuery({
		queryKey: ["users", selectedUserId],
		queryFn: () => fetchUser(selectedUserId!),
		enabled: !!selectedUserId,
	});

	// Mutations
	const updateUserMutation = useMutation({
		mutationFn: ({ id, data }: { id: string; data: UpdateUserInput }) => updateUser(id, data),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["users"] });
			setShowDemoteConfirm(false);
			setPendingSaveData(null);
		},
	});

	const disableMutation = useMutation({
		mutationFn: (id: string) => disableUser(id),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["users"] });
			setShowDisableConfirm(false);
		},
	});

	const enableMutation = useMutation({
		mutationFn: (id: string) => enableUser(id),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["users"] });
		},
	});

	const recoveryMutation = useMutation({
		mutationFn: (id: string) => sendRecoveryLink(id),
		onSuccess: () => {
			// Auto-clear success status after a few seconds
			setTimeout(() => recoveryMutation.reset(), 4000);
		},
	});

	const inviteMutation = useMutation({
		mutationFn: ({ email, role }: { email: string; role: number }) => inviteUser(email, role),
		onSuccess: (result, { email }) => {
			if (result.inviteUrl) {
				// No email provider — show copy-link view in the modal
				setInviteUrl(result.inviteUrl);
			} else {
				// Email sent — close modal
				setIsInviteOpen(false);
				toastManager.add({
					title: t`Invitation sent to ${email}`,
					variant: "success",
					timeout: 3000,
				});
			}
			// Refresh user list (invite token was created either way)
			void queryClient.invalidateQueries({ queryKey: ["users"] });
		},
	});

	// Handlers
	const handleSelectUser = (id: string) => {
		setSelectedUserId(id);
		setIsDetailOpen(true);
	};

	const handleCloseDetail = () => {
		setIsDetailOpen(false);
		// Keep selectedUserId for a moment to prevent flicker
		setTimeout(setSelectedUserId, 200, null);
	};

	const handleSave = (data: UpdateUserInput) => {
		if (!selectedUserId) return;

		// Check for role demotion — require confirmation.
		// Guard: only check when user data is loaded (currentRole defined).
		const currentRole = userDetailQuery.data?.role;
		if (data.role !== undefined && currentRole !== undefined && data.role < currentRole) {
			setPendingSaveData(data);
			setShowDemoteConfirm(true);
			return;
		}

		updateUserMutation.mutate({ id: selectedUserId, data });
	};

	const handleConfirmDemote = () => {
		if (selectedUserId && pendingSaveData) {
			updateUserMutation.mutate({ id: selectedUserId, data: pendingSaveData });
		}
	};

	const handleDisable = () => {
		setShowDisableConfirm(true);
	};

	const handleConfirmDisable = () => {
		if (selectedUserId) {
			disableMutation.mutate(selectedUserId);
		}
	};

	const handleEnable = () => {
		if (selectedUserId) {
			enableMutation.mutate(selectedUserId);
		}
	};

	const handleSendRecovery = () => {
		if (selectedUserId) {
			recoveryMutation.mutate(selectedUserId);
		}
	};

	const handleInvite = useSingleFlight((email: string, role: number) =>
		inviteMutation.mutateAsync({ email, role }),
	);

	// On the shared admin of a multi-site deployment, people are managed per company: Company
	// and Group admins get the company's Users page. With no site selected, Group admins pick
	// the company there.
	if (urlOrgId) {
		return <CompanyUsers orgId={urlOrgId} siteId={manifest?.multiSite?.siteId ?? null} />;
	}
	if (manifest?.multiSite && !manifest.multiSite.siteId) {
		return <CompanyUsers orgId={null} siteId={null} />;
	}
	if (siteOrgId !== null && siteOrg.data?.canManageMembers) {
		return <CompanyUsers orgId={siteOrgId} siteId={manifest?.multiSite?.siteId ?? null} />;
	}

	// Loading state
	if ((usersQuery.isLoading && !usersQuery.data) || (siteOrgId !== null && siteOrg.isLoading)) {
		return <UserListSkeleton />;
	}

	// Error state
	if (usersQuery.error) {
		return (
			<div className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/10 p-6 text-center">
				<p className="text-kumo-danger">{t`Failed to load users: ${usersQuery.error.message}`}</p>
				<button
					onClick={() => usersQuery.refetch()}
					className="mt-4 text-sm text-kumo-link underline"
				>
					{t`Try again`}
				</button>
			</div>
		);
	}

	const users = usersQuery.data?.pages.flatMap((p) => p.items) ?? [];
	const selectedUser = userDetailQuery.data ?? null;

	// On the shared admin of a multi-site deployment, a site's people and roles
	// come from its organization; the site only keeps copies of their accounts.
	const managingSiteId = manifest?.multiSite?.siteId ?? null;
	const managingOrgId = managingSiteId ? manifest?.multiSite?.orgId : undefined;
	if (managingOrgId !== undefined) {
		const panelUser = users.find((user) => user.id === permissionsUserId);
		return (
			<>
				<UserList
					users={users}
					isLoading={usersQuery.isFetching}
					hasMore={!!usersQuery.hasNextPage}
					searchQuery={searchQuery}
					roleFilter={roleFilter}
					onSearchChange={setSearchQuery}
					onRoleFilterChange={setRoleFilter}
					onLoadMore={() => void usersQuery.fetchNextPage()}
					onSelectUser={managingOrgId ? setPermissionsUserId : undefined}
					onInviteUser={siteOrg.data ? () => setInvitingToSite(true) : undefined}
					notice={<OrganizationManagedNotice orgId={managingOrgId} />}
				/>
				{invitingToSite && siteOrg.data && (
					<InvitePeopleDialog
						org={siteOrg.data}
						companies={[]}
						siteId={managingSiteId}
						siteOnly
						onClose={() => setInvitingToSite(false)}
					/>
				)}
				{managingOrgId && managingSiteId && permissionsUserId && (
					<SitePermissionsPanel
						key={permissionsUserId}
						orgId={managingOrgId}
						siteId={managingSiteId}
						userId={permissionsUserId}
						userName={panelUser?.name || panelUser?.email || ""}
						onClose={() => setPermissionsUserId(null)}
					/>
				)}
			</>
		);
	}

	return (
		<>
			<UserList
				users={users}
				isLoading={usersQuery.isFetching}
				hasMore={!!usersQuery.hasNextPage}
				searchQuery={searchQuery}
				roleFilter={roleFilter}
				onSearchChange={setSearchQuery}
				onRoleFilterChange={setRoleFilter}
				onSelectUser={handleSelectUser}
				onInviteUser={() => {
					inviteMutation.reset();
					setInviteUrl(null);
					setIsInviteOpen(true);
				}}
				onLoadMore={() => void usersQuery.fetchNextPage()}
			/>

			<UserDetail
				user={selectedUser}
				isLoading={userDetailQuery.isLoading}
				isOpen={isDetailOpen}
				isSaving={updateUserMutation.isPending}
				isSendingRecovery={recoveryMutation.isPending}
				recoverySent={recoveryMutation.isSuccess}
				recoveryError={recoveryMutation.error?.message ?? null}
				currentUserId={undefined} // Would come from session
				providerManagedName={manifest?.providerManagedName}
				onClose={handleCloseDetail}
				onSave={handleSave}
				onDisable={handleDisable}
				onEnable={handleEnable}
				onSendRecovery={handleSendRecovery}
			/>

			<InviteUserModal
				open={isInviteOpen}
				isSending={inviteMutation.isPending}
				error={inviteMutation.error}
				inviteUrl={inviteUrl}
				onOpenChange={(open) => {
					setIsInviteOpen(open);
					if (!open) {
						inviteMutation.reset();
						setInviteUrl(null);
					}
				}}
				onInvite={handleInvite}
			/>

			{/* Disable confirmation */}
			<ConfirmDialog
				open={showDisableConfirm}
				onClose={() => {
					setShowDisableConfirm(false);
					disableMutation.reset();
				}}
				title={t`Disable User?`}
				description={
					<Trans>
						Disabling <strong>{selectedUser?.name || selectedUser?.email}</strong> will prevent them
						from logging in until re-enabled. Their content will be preserved.
					</Trans>
				}
				confirmLabel={t`Disable User`}
				pendingLabel={t`Disabling...`}
				isPending={disableMutation.isPending}
				error={disableMutation.error}
				onConfirm={handleConfirmDisable}
			/>

			{/* Role demotion confirmation */}
			<ConfirmDialog
				open={showDemoteConfirm}
				onClose={() => {
					setShowDemoteConfirm(false);
					setPendingSaveData(null);
					updateUserMutation.reset();
				}}
				undoable
				title={t`Demote User?`}
				description={
					<Trans>
						Change <strong>{selectedUser?.name || selectedUser?.email}</strong> from{" "}
						<strong>{getRoleLabel(selectedUser?.role ?? 0)}</strong> to{" "}
						<strong>{getRoleLabel(pendingSaveData?.role ?? 0)}</strong>? They will lose access to
						higher-level features.
					</Trans>
				}
				confirmLabel={t`Demote User`}
				pendingLabel={t`Demoting...`}
				isPending={updateUserMutation.isPending}
				error={updateUserMutation.error}
				onConfirm={handleConfirmDemote}
			/>
		</>
	);
}
