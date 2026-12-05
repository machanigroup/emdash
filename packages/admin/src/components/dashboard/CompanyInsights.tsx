/**
 * Content insights side by side for every site the person may compare: every
 * company for Deployment Admins, otherwise the sites they edit.
 */

import { Button, LayerCard, Table } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchSiteInsights, siteAdminHref, type SiteInsights } from "../../lib/api/tasks.js";
import { cn } from "../../lib/utils.js";
import { DASHBOARD_CARD_BODY_CLASSES, DASHBOARD_CARD_CLASSES } from "./DashboardCard.js";

const PAGE_SIZE = 10;

export function CompanyInsights({ minSites = 2 }: { minSites?: number }) {
	const { t, i18n } = useLingui();
	const [page, setPage] = React.useState(1);
	const insights = useQuery({
		queryKey: ["multisite", "insights"],
		queryFn: fetchSiteInsights,
		retry: false,
	});
	const items = insights.data?.items ?? [];
	if (insights.isLoading || insights.isError || items.length < minSites) return null;

	const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
	const current = Math.min(page, pageCount);
	const shown = items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
	const n = (value: number | undefined) => (value === undefined ? "–" : i18n.number(value));
	const columns: Array<{ key: keyof NonNullable<SiteInsights["counts"]>; label: string }> = [
		{ key: "staleDrafts", label: t`Idle drafts` },
		{ key: "inReview", label: t`In review` },
		{ key: "publishedLast12Weeks", label: t`Published, 12 weeks` },
		{ key: "notUpdated", label: t`Not updated 6+ months` },
		{ key: "scheduledThisWeek", label: t`Scheduled this week` },
		{ key: "missingSeoDescription", label: t`No SEO description` },
		{ key: "imagesMissingAlt", label: t`Images without alt text` },
	];

	return (
		<LayerCard className={cn("min-w-0", DASHBOARD_CARD_CLASSES)} data-testid="company-insights">
			<LayerCard.Secondary className="flex min-w-0 items-center justify-between gap-3">
				<h2 className="min-w-0 truncate">{t`Compare companies`}</h2>
			</LayerCard.Secondary>
			<LayerCard.Primary className={cn("gap-0 p-0", DASHBOARD_CARD_BODY_CLASSES)}>
				<div className="overflow-x-auto">
					<Table>
						<Table.Header>
							<Table.Row>
								<Table.Head>{t`Company and site`}</Table.Head>
								{columns.map((column) => (
									<Table.Head key={column.key} className="text-end">
										{column.label}
									</Table.Head>
								))}
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{shown.map((site) => (
								<Table.Row key={site.siteId}>
									<Table.Cell>
										<a href={siteAdminHref("/", site.siteId)} className="grid min-w-0 no-underline">
											<span className="truncate font-medium" dir="auto">
												{site.siteName}
											</span>
											<span className="truncate text-xs text-kumo-subtle" dir="auto">
												{site.orgName}
											</span>
										</a>
									</Table.Cell>
									{columns.map((column) => (
										<Table.Cell key={column.key} className="text-end tabular-nums">
											{site.counts ? n(site.counts[column.key]) : t`Unavailable`}
										</Table.Cell>
									))}
								</Table.Row>
							))}
						</Table.Body>
					</Table>
				</div>
				{pageCount > 1 && (
					<nav
						aria-label={t`Pages`}
						className="flex items-center justify-end gap-2 border-t border-kumo-line px-4 py-2 text-sm"
					>
						<span className="text-kumo-subtle tabular-nums">{t`Page ${current} of ${pageCount}`}</span>
						<Button
							size="sm"
							variant="secondary"
							disabled={current <= 1}
							onClick={() => setPage(current - 1)}
						>
							{t`Previous`}
						</Button>
						<Button
							size="sm"
							variant="secondary"
							disabled={current >= pageCount}
							onClick={() => setPage(current + 1)}
						>
							{t`Next`}
						</Button>
					</nav>
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}
