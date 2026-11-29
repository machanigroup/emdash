import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchOrganizations } from "../../lib/api";
import { AccessDenied, AccessLoading } from "../RequireAdmin.js";

/** Renders its children only for Deployment Admins, who can monitor every site. */
export function RequireDeploymentAdmin({ children }: { children: React.ReactNode }) {
	const { t } = useLingui();
	const { data, isLoading } = useQuery({
		queryKey: ["multisite", "orgs"],
		queryFn: fetchOrganizations,
	});

	if (isLoading) return <AccessLoading />;
	if (!data?.canMonitor) {
		return <AccessDenied description={t`Only Deployment Admins can view this page.`} />;
	}
	return <>{children}</>;
}
