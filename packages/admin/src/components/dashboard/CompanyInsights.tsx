/**
 * Content insights side by side for every site the person may compare: every
 * company for Deployment Admins, otherwise the sites they edit.
 */

import { Button, LayerCard, LayerDialog, Table } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchSiteInsights, siteAdminHref, type SiteInsights } from "../../lib/api/tasks.js";
import { cn } from "../../lib/utils.js";
import {
	CARD_ROW_CLASSES,
	DASHBOARD_CARD_BODY_CLASSES,
	dashboardCardBodyProps,
	DASHBOARD_CARD_CLASSES,
} from "./DashboardCard.js";

const PAGE_SIZE = 10;

type CountKey = keyof NonNullable<SiteInsights["counts"]>;

export function CompanyInsights({ minSites = 2 }: { minSites?: number }) {
	const { t, i18n } = useLingui();
	const [page, setPage] = React.useState(1);
	const [openSiteId, setOpenSiteId] = React.useState<string | null>(null);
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
	const openSite = items.find((site) => site.siteId === openSiteId) ?? null;
	const n = (value: number | undefined) => (value === undefined ? "–" : i18n.number(value));
	const columns: Array<{ key: CountKey; label: string }> = [
		{ key: "staleDrafts", label: t`Idle drafts` },
		{ key: "inReview", label: t`In review` },
		{ key: "publishedLast12Weeks", label: t`Published, 12 weeks` },
		{ key: "notUpdated", label: t`Not updated 6+ months` },
		{ key: "scheduledThisWeek", label: t`Scheduled this week` },
		{ key: "missingSeoDescription", label: t`No SEO description` },
		{ key: "imagesMissingAlt", label: t`Images without alt text` },
	];
	// A stacked row shows three numbers with short labels; its details show them all.
	const keyColumns: Array<{ key: CountKey; label: string }> = [
		{ key: "inReview", label: t`In review` },
		{ key: "staleDrafts", label: t`Idle` },
		{ key: "publishedLast12Weeks", label: t`Published` },
	];

	return (
		<LayerCard className={cn("min-w-0", DASHBOARD_CARD_CLASSES)} data-testid="company-insights">
			<LayerCard.Secondary className="flex min-w-0 items-center justify-between gap-3">
				<h2 className="min-w-0 truncate">{t`Compare companies`}</h2>
			</LayerCard.Secondary>
			<LayerCard.Primary
				className={cn("@container/compare gap-0 p-0", DASHBOARD_CARD_BODY_CLASSES)}
				{...dashboardCardBodyProps({ "aria-label": t`Compare companies` })}
			>
				{/* The full table needs about 56rem; narrower cards list each site as a row. */}
				<div className="hidden min-w-0 @4xl/compare:block" data-testid="company-insights-table">
					<Table className="w-full table-fixed">
						<Table.Header>
							<Table.Row>
								<Table.Head className="w-[22%] whitespace-normal">{t`Company and site`}</Table.Head>
								{columns.map((column) => (
									<Table.Head key={column.key} className="text-end whitespace-normal break-words">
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
				<ul
					aria-label={t`Compare companies`}
					className="divide-y divide-kumo-line @4xl/compare:hidden"
					data-testid="company-insights-rows"
				>
					{shown.map((site) => (
						<li key={site.siteId} className="min-w-0">
							<button
								type="button"
								className={cn(CARD_ROW_CLASSES, "w-full text-start")}
								aria-haspopup="dialog"
								onClick={() => setOpenSiteId(site.siteId)}
							>
								<span className="grid min-w-0">
									<span className="truncate font-medium" dir="auto">
										{site.siteName}
									</span>
									<span className="truncate text-xs text-kumo-subtle" dir="auto">
										{site.orgName}
									</span>
								</span>
								{site.counts ? (
									<dl className="grid shrink-0 grid-cols-3 gap-3 text-end">
										{keyColumns.map((column) => (
											<div key={column.key} className="grid w-16">
												<dt className="truncate text-xs text-kumo-subtle">{column.label}</dt>
												<dd className="tabular-nums">{n(site.counts?.[column.key])}</dd>
											</div>
										))}
									</dl>
								) : (
									<span className="shrink-0 text-sm text-kumo-subtle">{t`Unavailable`}</span>
								)}
							</button>
						</li>
					))}
				</ul>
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
			<LayerDialog.Root
				open={openSite !== null}
				onOpenChange={(isOpen: boolean) => !isOpen && setOpenSiteId(null)}
			>
				{openSite && (
					<LayerDialog.Content size="sm">
						<LayerDialog.Title>
							<span dir="auto">{openSite.siteName}</span>
						</LayerDialog.Title>
						<LayerDialog.Description>
							<span dir="auto">{openSite.orgName}</span>
						</LayerDialog.Description>
						<LayerDialog.Body>
							{openSite.counts ? (
								<dl className="grid gap-2" data-testid="company-insights-details">
									{columns.map((column) => (
										<div key={column.key} className="flex items-baseline justify-between gap-4">
											<dt className="min-w-0 text-kumo-subtle">{column.label}</dt>
											<dd className="tabular-nums">{n(openSite.counts?.[column.key])}</dd>
										</div>
									))}
								</dl>
							) : (
								<p className="text-pretty text-kumo-subtle">
									{t`This site's numbers couldn't be read.`}
								</p>
							)}
						</LayerDialog.Body>
						<LayerDialog.Actions dismissLabel={t`Close`}>
							<LayerDialog.Action
								onClick={() => window.location.assign(siteAdminHref("/", openSite.siteId))}
							>
								{t`Open site`}
							</LayerDialog.Action>
						</LayerDialog.Actions>
					</LayerDialog.Content>
				)}
			</LayerDialog.Root>
		</LayerCard>
	);
}
