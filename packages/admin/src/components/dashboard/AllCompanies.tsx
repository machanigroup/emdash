/**
 * One card per company of a multi-site deployment, for Deployment Admins.
 */

import { Badge, Banner } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";

import { DASHBOARD_FEATURES, fetchPluginStoreSummary } from "../../lib/api/dashboard-overview.js";
import { fetchSiteHealth, type SiteHealth } from "../../lib/api/multisite-ops.js";
import type { OrganizationSummary } from "../../lib/api/multisite.js";
import { siteHealthProblems } from "../../lib/site-health.js";
import { formatDate, formatRelativeTime } from "../../lib/utils.js";
import { CardEmpty, CardSkeleton, DashboardCard } from "./DashboardCard.js";

/** A route that exists only once the plugin store is installed. */
const PLUGIN_STORE_PATH = "/organizations/plugin-store" as LinkProps["to"];

export const ALL_COMPANIES_HEALTH_QUERY_KEY = ["multisite", "health"] as const;

export interface CompanySummary {
	id: string;
	name: string;
	sites: number;
	activeSites: number;
	needingAttention: number;
	upcoming: number;
	didNotPublish: number;
	failedNotices: number;
	lastPublishAt: string | null;
	/** The oldest of the active sites' newest backups; null when a site has none. */
	oldestBackupAt: string | null;
	missingBackups: number;
}

/** The key numbers of each company, from the health of every site. */
export function summarizeCompanies(
	orgs: Array<Pick<OrganizationSummary, "id" | "name">>,
	sites: SiteHealth[],
): CompanySummary[] {
	return orgs.map((org) => {
		const own = sites.filter((site) => site.orgId === org.id);
		const active = own.filter((site) => site.status === "active");
		let lastPublishAt: string | null = null;
		let oldestBackupAt: string | null = null;
		let missingBackups = 0;
		for (const site of active) {
			const published = site.lastPublish?.at;
			if (published && (!lastPublishAt || published > lastPublishAt)) lastPublishAt = published;
			const backup = site.backup?.lastAt;
			if (!backup) missingBackups++;
			else if (!oldestBackupAt || backup < oldestBackupAt) oldestBackupAt = backup;
		}
		return {
			id: org.id,
			name: org.name,
			sites: own.length,
			activeSites: active.length,
			needingAttention: own.filter((site) => siteHealthProblems(site).length > 0).length,
			upcoming: active.reduce((sum, site) => sum + (site.scheduled?.upcoming ?? 0), 0),
			didNotPublish: active.reduce(
				(sum, site) =>
					sum + (site.scheduled ? site.scheduled.overdue + site.scheduled.rejected : 0),
				0,
			),
			failedNotices: active.filter((site) => site.lastWebhook?.status === "failed").length,
			lastPublishAt,
			oldestBackupAt,
			missingBackups,
		};
	});
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
	return (
		<div className="flex min-w-0 items-center justify-between gap-3 px-4 py-2">
			<dt className="min-w-0 text-pretty text-kumo-subtle">{label}</dt>
			<dd className="shrink-0 text-end font-medium tabular-nums">{children}</dd>
		</div>
	);
}

function Ago({ at }: { at: string }) {
	const { i18n } = useLingui();
	return (
		<time
			dateTime={at}
			title={formatDate(at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })}
		>
			<bdi>{formatRelativeTime(at, i18n.locale)}</bdi>
		</time>
	);
}

function CompanyCard({ company }: { company: CompanySummary }) {
	const { t, i18n } = useLingui();
	const activeSites = i18n.number(company.activeSites);
	const totalSites = i18n.number(company.sites);
	return (
		<DashboardCard
			title={
				<Link
					to="/organizations/$orgId"
					params={{ orgId: company.id }}
					className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand"
				>
					<bdi dir="auto">{company.name}</bdi>
				</Link>
			}
			action={
				company.sites === 0 ? undefined : company.needingAttention > 0 ? (
					<Badge variant="error">
						{plural(company.needingAttention, {
							one: "# site needs attention",
							other: "# sites need attention",
						})}
					</Badge>
				) : (
					<Badge variant="success">{t`All healthy`}</Badge>
				)
			}
			data-testid="company-card"
		>
			{company.sites === 0 ? (
				<CardEmpty title={t`No sites yet`}>
					{t`Add a site to this company to see its health here.`}
				</CardEmpty>
			) : (
				<dl className="divide-y divide-kumo-line text-sm">
					<Metric label={t`Sites`}>
						{company.activeSites === company.sites
							? i18n.number(company.sites)
							: t`${activeSites} of ${totalSites} active`}
					</Metric>
					<Metric label={t`Scheduled`}>{i18n.number(company.upcoming)}</Metric>
					<Metric label={t`Didn't publish`}>
						{company.didNotPublish > 0 ? (
							<Badge variant="error">{i18n.number(company.didNotPublish)}</Badge>
						) : (
							i18n.number(0)
						)}
					</Metric>
					<Metric label={t`Failed publish notices`}>
						{company.failedNotices > 0 ? (
							<Badge variant="error">{i18n.number(company.failedNotices)}</Badge>
						) : (
							i18n.number(0)
						)}
					</Metric>
					<Metric label={t`Last publish`}>
						{company.lastPublishAt ? <Ago at={company.lastPublishAt} /> : t`Never`}
					</Metric>
					<Metric label={t`Oldest backup`}>
						{company.missingBackups > 0 ? (
							<Badge variant="warning">
								{plural(company.missingBackups, {
									one: "# site without one",
									other: "# sites without one",
								})}
							</Badge>
						) : company.oldestBackupAt ? (
							<Ago at={company.oldestBackupAt} />
						) : (
							t`None`
						)}
					</Metric>
				</dl>
			)}
		</DashboardCard>
	);
}

export function AllCompanies({ orgs }: { orgs: OrganizationSummary[] }) {
	const { t, i18n } = useLingui();
	const health = useQuery({
		queryKey: ALL_COMPANIES_HEALTH_QUERY_KEY,
		queryFn: fetchSiteHealth,
	});
	const store = useQuery({
		queryKey: ["dashboard", "plugin-store-summary"],
		queryFn: fetchPluginStoreSummary,
		enabled: DASHBOARD_FEATURES.pluginStore,
		retry: false,
	});
	const companies = health.data ? summarizeCompanies(orgs, health.data.items) : [];
	const checkedAt = health.data
		? formatDate(health.data.checkedAt, i18n.locale, { timeStyle: "short" })
		: "";
	const attention = companies.reduce((sum, company) => sum + company.needingAttention, 0);

	return (
		<div className="space-y-4" data-testid="dashboard-all-companies">
			<div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
				<p className="text-sm text-pretty text-kumo-subtle">
					{health.data
						? plural(attention, {
								one: "One site across the group needs attention.",
								other: "# sites across the group need attention.",
							})
						: t`Checking every site…`}
				</p>
				<div className="flex flex-wrap items-center gap-3 text-sm">
					{store.data && (
						<Link to={PLUGIN_STORE_PATH} className="text-kumo-brand hover:underline">
							{plural(store.data.updates, {
								one: "# plugin update available",
								other: "# plugin updates available",
							})}
						</Link>
					)}
					<Link to="/organizations/health" className="text-kumo-brand hover:underline">
						{t`Open site health`}
					</Link>
					{health.data && <span className="text-kumo-subtle">{t`Checked ${checkedAt}`}</span>}
				</div>
			</div>
			{health.isError ? (
				<Banner
					variant="error"
					title={t`Could not check the sites`}
					description={t`Refresh the page or open Site health.`}
				/>
			) : health.isLoading ? (
				<div className="grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-3">
					{[0, 1, 2].map((key) => (
						<DashboardCard key={key} title={t`Loading`}>
							<CardSkeleton rows={4} />
						</DashboardCard>
					))}
				</div>
			) : companies.length === 0 ? (
				<DashboardCard title={t`All companies`}>
					<CardEmpty title={t`No companies yet`}>
						{t`Create an organization in Organizations to manage its sites from here.`}
					</CardEmpty>
				</DashboardCard>
			) : (
				<div className="grid grid-cols-1 items-start gap-4 @xl:grid-cols-2 @4xl:grid-cols-3">
					{companies.map((company) => (
						<CompanyCard key={company.id} company={company} />
					))}
				</div>
			)}
		</div>
	);
}
