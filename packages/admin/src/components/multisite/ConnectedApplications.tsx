import { Banner, Button, Loader } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Plugs } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	type ConnectedApplication,
	fetchConnectedApplications,
	revokeConnectedApplication,
} from "../../lib/api";
import { parseTimestamp } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { SettingRow, SettingsFrame, SettingsSection } from "../settings/SettingsLayout.js";

const QUERY_KEY = ["multisite", "connections"];

/**
 * The AI clients and other applications the signed-in person has connected
 * through the shared admin host, each with the site it acts on, and a way to
 * disconnect them.
 */
export function ConnectedApplications() {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const [revoking, setRevoking] = React.useState<ConnectedApplication | null>(null);

	const { data, isLoading, error } = useQuery({
		queryKey: QUERY_KEY,
		queryFn: fetchConnectedApplications,
	});

	const revokeMutation = useMutation({
		mutationFn: (id: string) => revokeConnectedApplication(id),
		onSuccess: () => {
			setRevoking(null);
			void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
		},
	});

	const nameOf = (app: ConnectedApplication | null) =>
		app?.clientName || app?.clientId || t`Unnamed application`;

	return (
		<SettingsFrame
			title={t`Connected applications`}
			description={t`AI clients and other applications you allowed to work on your sites. Each one acts on one site, with your role there.`}
		>
			<SettingsSection title={t`Applications`}>
				{isLoading ? (
					<SettingRow className="flex justify-center py-8">
						<Loader />
					</SettingRow>
				) : error ? (
					<SettingRow>
						<Banner variant="error">{t`The connected applications could not be loaded.`}</Banner>
					</SettingRow>
				) : data && data.length > 0 ? (
					data.map((app) => (
						<SettingRow key={app.id}>
							<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
								<div className="min-w-0 flex-1">
									<span className="block truncate text-sm font-medium" title={nameOf(app)}>
										{nameOf(app)}
									</span>
									<dl className="mt-2 grid gap-1 text-sm leading-5">
										<div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:gap-2">
											<dt className="shrink-0 font-medium">{t`Site`}</dt>
											<dd className="min-w-0 truncate text-kumo-subtle">
												{app.site?.name ?? t`No site`}
											</dd>
										</div>
										<div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:gap-2">
											<dt className="shrink-0 font-medium">{t`Permissions`}</dt>
											<dd className="min-w-0 break-words text-kumo-subtle" dir="ltr">
												{app.scopes.join(", ")}
											</dd>
										</div>
										<div className="flex gap-1.5 text-kumo-subtle">
											<dt>{t`Connected`}</dt>
											<dd className="tabular-nums">
												{i18n.date(parseTimestamp(app.createdAt), { dateStyle: "medium" })}
											</dd>
										</div>
									</dl>
								</div>
								<div className="flex shrink-0 justify-end">
									<Button
										variant="ghost"
										size="sm"
										icon={<Plugs />}
										className="text-kumo-danger"
										aria-label={t`Disconnect ${nameOf(app)}`}
										onClick={() => {
											revokeMutation.reset();
											setRevoking(app);
										}}
									>
										{t`Disconnect`}
									</Button>
								</div>
							</div>
						</SettingRow>
					))
				) : (
					<SettingRow className="py-8 text-center text-sm text-kumo-subtle">
						{t`No applications are connected. When you connect an AI client such as Claude to this admin, it appears here.`}
					</SettingRow>
				)}
			</SettingsSection>

			<ConfirmDialog
				open={revoking !== null}
				onClose={() => setRevoking(null)}
				title={t`Disconnect application?`}
				description={t`${nameOf(revoking)} can no longer work on ${revoking?.site?.name ?? t`your sites`}. You can connect it again later.`}
				confirmLabel={t`Disconnect`}
				pendingLabel={t`Disconnecting...`}
				isPending={revokeMutation.isPending}
				error={revokeMutation.error}
				onConfirm={() => revoking && revokeMutation.mutate(revoking.id)}
			/>
		</SettingsFrame>
	);
}
