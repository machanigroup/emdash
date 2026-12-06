import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchOrganizations } from "../../lib/api";
import { retryUnlessTimeout, timeoutSignal } from "../../lib/api/query-timeout.js";
import { LoadError } from "../LoadError.js";
import { AccessDenied, AccessLoading } from "../RequireAdmin.js";

/** Renders its children only for Deployment Admins, who can monitor every site. */
export function RequireDeploymentAdmin({ children }: { children: React.ReactNode }) {
	const { t } = useLingui();
	const { data, isLoading, error, refetch, isFetching } = useQuery({
		queryKey: ["multisite", "orgs"],
		queryFn: ({ signal }) => fetchOrganizations({ signal: timeoutSignal(signal) }),
		retry: retryUnlessTimeout,
	});

	if (isLoading) return <AccessLoading />;
	if (error && !data) {
		return (
			<LoadError
				title={t`Couldn't check your access to this page`}
				error={error}
				onRetry={() => void refetch()}
				retrying={isFetching}
			/>
		);
	}
	if (!data?.canMonitor) {
		return <AccessDenied description={t`Only Deployment Admins can view this page.`} />;
	}
	return <>{children}</>;
}
