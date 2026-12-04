/**
 * The signed-in user's sessions, with "signed in from" details and sign-out.
 */

import { Badge, Banner, Button, Loader, useKumoToastManager } from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { fetchSessions, revokeOtherSessions, revokeSession, type UserSession } from "../../lib/api";
import { formatRelativeTime } from "../../lib/utils.js";
import { SettingRow, SettingsSection } from "./SettingsLayout.js";

const EARLIER_SIGN_IN = msg`Earlier sign-in`;

const METHOD_LABELS: Record<string, MessageDescriptor> = {
	passkey: msg`Passkey`,
	oauth: msg`Sign-in provider`,
	magic_link: msg`Email link`,
	handoff: msg`Link from the admin`,
	external: msg`External provider`,
	legacy: EARLIER_SIGN_IN,
};

const BROWSERS: Array<[RegExp, string]> = [
	[/Edg\//, "Edge"],
	[/OPR\//, "Opera"],
	[/Firefox\//, "Firefox"],
	[/Chrome\//, "Chrome"],
	[/Safari\//, "Safari"],
];
const SYSTEMS: Array<[RegExp, string]> = [
	[/iPhone|iPad/, "iOS"],
	[/Android/, "Android"],
	[/Mac OS X/, "macOS"],
	[/Windows/, "Windows"],
	[/CrOS/, "ChromeOS"],
	[/Linux/, "Linux"],
];

function match(table: Array<[RegExp, string]>, value: string): string | null {
	return table.find(([pattern]) => pattern.test(value))?.[1] ?? null;
}

/** Sessions shown before "Show more"; the current one is always among them. */
const SESSIONS_SHOWN = 5;

export function SessionList() {
	const { t, i18n } = useLingui();
	const [showAll, setShowAll] = React.useState(false);
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const { data, isLoading, error } = useQuery({ queryKey: ["sessions"], queryFn: fetchSessions });

	const onDone = (title: string) => {
		void queryClient.invalidateQueries({ queryKey: ["sessions"] });
		toastManager.add({ title, variant: "success", timeout: 3000 });
	};
	const onFail = (title: string) => (mutationError: Error) =>
		toastManager.add({
			title,
			description: mutationError.message,
			variant: "error",
			timeout: 5000,
		});

	const revokeMutation = useMutation({
		mutationFn: (id: string) => revokeSession(id),
		onSuccess: () => onDone(t`Session signed out`),
		onError: onFail(t`Failed to sign out the session`),
	});
	const revokeOthersMutation = useMutation({
		mutationFn: revokeOtherSessions,
		onSuccess: () => onDone(t`Other sessions signed out`),
		onError: onFail(t`Failed to sign out other sessions`),
	});

	const deviceLabel = (session: UserSession) => {
		const agent = session.userAgent ?? "";
		const browser = match(BROWSERS, agent);
		const system = match(SYSTEMS, agent);
		if (browser && system) return t`${browser} on ${system}`;
		return browser ?? system ?? t`Unknown device`;
	};

	const others = data?.filter((session) => !session.current) ?? [];
	const ordered = [...(data?.filter((session) => session.current) ?? []), ...others];
	const shown = showAll ? ordered : ordered.slice(0, SESSIONS_SHOWN);
	const hiddenCount = ordered.length - shown.length;

	return (
		<SettingsSection
			title={t`Signed-in sessions`}
			description={t`Where you're signed in. Sign out any session you don't recognize.`}
		>
			{isLoading ? (
				<SettingRow>
					<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
						<Loader size="sm" />
						<span>{t`Loading...`}</span>
					</div>
				</SettingRow>
			) : error ? (
				<SettingRow>
					<Banner
						variant="error"
						title={t`Failed to load sessions`}
						description={error instanceof Error ? error.message : undefined}
						role="alert"
					/>
				</SettingRow>
			) : (
				<>
					{shown.map((session) => (
						<SettingRow key={session.id} className="@container">
							<div className="flex flex-col gap-2 @md:flex-row @md:items-center @md:justify-between">
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-2 text-sm font-medium">
										<span>{deviceLabel(session)}</span>
										{session.current && <Badge variant="primary">{t`This session`}</Badge>}
									</div>
									<div className="text-sm text-kumo-subtle">
										{session.ip ? (
											<span>
												<Trans>
													From <bdi dir="ltr">{session.ip}</bdi>
												</Trans>
												{" · "}
											</span>
										) : null}
										<span>{t(METHOD_LABELS[session.method] ?? EARLIER_SIGN_IN)}</span>
										{" · "}
										<span>
											{t`Signed in ${formatRelativeTime(session.createdAt, i18n.locale)}`}
										</span>
										{" · "}
										<span>
											{t`Last active ${formatRelativeTime(session.lastSeenAt, i18n.locale)}`}
										</span>
									</div>
								</div>
								{!session.current && (
									<Button
										variant="secondary"
										size="sm"
										disabled={revokeMutation.isPending}
										onClick={() => revokeMutation.mutate(session.id)}
									>
										{t`Sign out`}
									</Button>
								)}
							</div>
						</SettingRow>
					))}
					{hiddenCount > 0 && (
						<SettingRow className="py-2">
							<Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
								{plural(hiddenCount, {
									one: "Show # more session",
									other: "Show # more sessions",
								})}
							</Button>
						</SettingRow>
					)}
					{others.length > 0 && (
						<SettingRow>
							<div className="flex justify-end">
								<Button
									variant="destructive"
									size="sm"
									disabled={revokeOthersMutation.isPending}
									onClick={() => revokeOthersMutation.mutate()}
								>
									{t`Sign out all other sessions`}
								</Button>
							</div>
						</SettingRow>
					)}
				</>
			)}
		</SettingsSection>
	);
}
