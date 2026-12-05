import {
	Badge,
	Banner,
	Button,
	DropdownMenu,
	LayerCard,
	SkeletonLine,
	Tabs,
} from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	CaretDown,
	FileArrowUp,
	House,
	PencilSimple,
	Plus,
	Upload,
	X,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import { fetchOrganizations, type AdminManifest } from "../lib/api";
import { fetchCalendarPage } from "../lib/api/calendar.js";
import { useCurrentUser } from "../lib/api/current-user.js";
import type { CollectionStats, DashboardStats, RecentItem } from "../lib/api/dashboard";
import { dismissScheduledPolicyRejection, fetchDashboardStats } from "../lib/api/dashboard";
import {
	DASHBOARD_FEATURES,
	fetchDashboardOverview,
	fetchReviewSummary,
	fetchUnreadSummary,
	lastVisitKey,
	readLastVisit,
	writeLastVisit,
} from "../lib/api/dashboard-overview.js";
import { fetchSiteInsights } from "../lib/api/tasks.js";
import { fetchTransferCapabilities, TRANSFER_CAPABILITIES_QUERY_KEY } from "../lib/api/transfer.js";
import { getEntryTitle } from "../lib/entryTitle.js";
import { useLandingPage } from "../lib/landing-page.js";
import { hasAdminPermission } from "../lib/permissions.js";
import { usePluginWidget } from "../lib/plugin-context";
import { cn, formatDate, formatRelativeTime } from "../lib/utils.js";
import { getCollectionNavIcon } from "./admin-navigation-icons.js";
import { ArrowNext } from "./ArrowIcons";
import { ContentStatusIcon, type ContentStatusState } from "./ContentStatusBadge.js";
import { CoreUpdateBanner } from "./CoreUpdateBanner.js";
import { AllCompanies } from "./dashboard/AllCompanies.js";
import { CompanyInsights } from "./dashboard/CompanyInsights.js";
import { ContentInsights } from "./dashboard/ContentInsights.js";
import {
	DASHBOARD_CARD_BODY_CLASSES,
	DASHBOARD_CARD_CLASSES,
	DASHBOARD_CARD_MIN_HEIGHT_REM,
	dashboardCardBodyProps,
} from "./dashboard/DashboardCard.js";
import { DashboardGreeting } from "./dashboard/DashboardGreeting.js";
import {
	attentionTotal,
	Leads,
	NeedsAttention,
	Publishing,
	SiteHealthCard,
	siteHealthProblems,
	TeamActivity,
	type AttentionCounts,
} from "./dashboard/OpsWidgets.js";
import { TasksCard } from "./dashboard/TasksCard.js";
import { getMutationError } from "./DialogError.js";
import { MarketplaceMigrationBanner } from "./MarketplaceMigrationBanner.js";
import { useCurrentSite } from "./multisite/SiteContext.js";
import { RouterLinkButton } from "./RouterLinkButton";
import { SandboxedPluginWidget } from "./SandboxedPluginWidget";
import {
	declaredLabelTranslator,
	NavIcon,
	resolvePluginWidgetTitle,
	visibleCollectionEntries,
} from "./Sidebar.js";

const DASHBOARD_STATUS_STATES: Record<string, ContentStatusState> = {
	published: "published",
	draft: "draft",
	scheduled: "scheduled",
	pending: "pendingChanges",
	pending_changes: "pendingChanges",
	private: "private",
	archived: "archived",
};

const ROLE_ADMIN = 50;
const ROLE_EDITOR = 40;
const ROLE_CONTRIBUTOR = 20;

const SITE_IMPORT_HINT_DISMISSED_KEY = "emdash:dashboard:site-import-hint-dismissed";

const QUICK_ACTION_BUTTON_LIMIT = 3;
const REJECTION_PREVIEW_COUNT = 3;
const COLLECTION_COLLAPSE_AFTER = 12;
const COLLECTION_PREVIEW_COUNT = 10;

export interface DashboardProps {
	manifest: AdminManifest;
}

/**
 * Admin dashboard: a greeting, what needs attention, the site's operations at a
 * glance, and for Deployment Admins every company of the group.
 */
export function Dashboard({ manifest }: DashboardProps) {
	const { t } = useLingui();
	const { data: user } = useCurrentUser();
	const role = user?.role ?? 0;
	const {
		data: stats,
		isLoading,
		isError,
	} = useQuery({
		queryKey: ["dashboard-stats"],
		queryFn: fetchDashboardStats,
		refetchOnWindowFocus: true,
	});
	const hasDashboardData = stats !== undefined;
	const showDashboardData = !isError || hasDashboardData;
	const widgets = dashboardWidgets(manifest);
	const mainWidgets = widgets.filter((widget) => widget.size !== "third");
	const sideWidgets = widgets.filter((widget) => widget.size === "third");

	const multiSite = manifest.multiSite ?? null;
	const site = useCurrentSite();
	const ops = useOpsOverview(manifest, user, site?.id ?? multiSite?.siteId ?? null);
	const { data: orgs } = useQuery({
		queryKey: ["multisite", "orgs"],
		queryFn: fetchOrganizations,
		enabled: multiSite !== null && role >= ROLE_ADMIN,
		retry: false,
	});
	const canMonitor = orgs?.canMonitor === true;
	// Compare companies shows only with two or more sites to compare (the card's own query).
	const { data: siteInsights } = useQuery({
		queryKey: ["multisite", "insights"],
		queryFn: fetchSiteInsights,
		enabled: multiSite !== null && role >= ROLE_CONTRIBUTOR,
		retry: false,
	});
	const compareCompanies = (siteInsights?.items?.length ?? 0) >= 2;
	const [view, setView] = React.useState<"site" | "all">("site");

	const scheduledProblems =
		stats && hasAdminPermission(user, "content:read_drafts")
			? stats.collections.reduce((sum, c) => sum + (c.overdueScheduled ?? 0), 0) +
				(stats.policyRejectedScheduled ?? 0)
			: null;
	const attention: AttentionCounts = {
		reviews: ops.reviews ? ops.reviews.count : null,
		unread: ops.unread ? ops.unread.count : null,
		failingChecks: ops.overview.data?.health
			? siteHealthProblems(ops.overview.data.health).length
			: null,
		scheduledProblems,
	};
	const showAttention = role >= ROLE_CONTRIBUTOR;
	const attentionKnown = showAttention && !ops.overview.isLoading && !isLoading;

	const context = site
		? [site.orgName, site.name].filter((part, index, all) => part && all.indexOf(part) === index)
		: [manifest.admin?.siteName ?? manifest.siteTitle ?? ""].filter(Boolean);

	return (
		<div data-testid="dashboard" className="@container h-full overflow-y-auto overscroll-contain">
			<div className="flex min-h-full flex-col gap-4 p-4 @md:h-full @md:p-6">
				{manifest.marketplace && role >= ROLE_ADMIN && <MarketplaceMigrationBanner />}
				<div className="flex shrink-0 flex-col gap-3 @4xl:flex-row @4xl:items-end @4xl:justify-between">
					<DashboardGreeting
						user={user}
						context={context}
						attention={attentionKnown ? attentionTotal(attention) : undefined}
					/>
					<div className="flex min-w-0 flex-wrap items-center gap-2">
						{canMonitor && (
							<Tabs
								value={view}
								onValueChange={(value) => setView(value === "all" ? "all" : "site")}
								tabs={[
									{ value: "site", label: t`This site` },
									{ value: "all", label: t`All companies` },
								]}
								className="w-full max-w-full sm:w-fit"
								listClassName="w-full"
							/>
						)}
						{manifest.admin?.quickActions !== false && <QuickActions manifest={manifest} />}
					</div>
				</div>

				{view === "all" && canMonitor ? (
					<div className="min-h-0 flex-1 @md:overflow-y-auto">
						<AllCompanies orgs={orgs?.items ?? []} />
					</div>
				) : (
					<>
						<div className="flex shrink-0 flex-col gap-3 empty:hidden @md:max-h-[40%] @md:overflow-y-auto">
							<LandingPageCard manifest={manifest} />
							<CoreUpdateBanner />
							{isError && <DashboardDataError />}
							{showDashboardData && stats && role >= ROLE_ADMIN && <SiteImportHint stats={stats} />}
							{showDashboardData && stats && (
								<SchedulerWarning stats={stats} canDismissPolicy={role >= ROLE_EDITOR} />
							)}
						</div>

						<DashboardGrid
							cells={[
								// In priority order: when the screen has no room for every card, the last ones move to
								// the "More" page, so Compare companies and Insights go first.
								showAttention && {
									key: "attention",
									testId: "dashboard-ops",
									// Its message and three counts are the dashboard's key content.
									minRem: NEEDS_ATTENTION_MIN_REM,
									node: <NeedsAttention counts={attention} loading={!attentionKnown} />,
								},
								showAttention && {
									key: "publishing",
									weight: 2,
									node: (
										<Publishing
											data={ops.overview.data?.publishing}
											loading={ops.overview.isLoading}
											error={ops.overview.isError}
											showCalendar={!manifest.admin?.hiddenNavItems?.includes("calendar")}
										/>
									),
								},
								showAttention &&
									ops.showHealth && {
										key: "health",
										minRem: SITE_HEALTH_MIN_REM,
										node: (
											<SiteHealthCard
												data={ops.overview.data?.health}
												loading={ops.overview.isLoading}
												error={ops.overview.isError}
											/>
										),
									},
								role >= ROLE_CONTRIBUTOR && {
									key: "tasks",
									weight: 2,
									node: <TasksCard />,
								},
								showAttention &&
									ops.showActivity && {
										key: "activity",
										weight: 2,
										node: (
											<TeamActivity
												items={ops.overview.data?.activity?.items}
												loading={ops.overview.isLoading}
												error={ops.overview.isError}
											/>
										),
									},
								showAttention &&
									ops.showLeads && {
										key: "leads",
										node: (
											<Leads
												data={ops.overview.data?.leads}
												loading={ops.overview.isLoading}
												error={ops.overview.isError}
											/>
										),
									},
								showDashboardData && {
									key: "overview",
									node: (
										<SummaryMetrics
											stats={stats}
											loading={isLoading}
											linkCalendar={
												role >= ROLE_CONTRIBUTOR &&
												!manifest.admin?.hiddenNavItems?.includes("calendar")
											}
										/>
									),
								},
								showDashboardData && {
									key: "content",
									node: (
										<CollectionList
											collections={stats?.collections ?? []}
											manifest={manifest}
											loading={isLoading}
										/>
									),
								},
								...pluginCells(sideWidgets),
								showDashboardData && {
									key: "recent",
									weight: 2,
									node: (
										<RecentActivity
											items={stats?.recentItems ?? []}
											loading={isLoading}
											multipleCollections={
												visibleCollectionEntries(manifest.collections).length > 1
											}
										/>
									),
								},
								showDashboardData &&
									stats &&
									role >= ROLE_CONTRIBUTOR &&
									stats.collections.some((collection) => collection.scheduled > 0) && {
										key: "upcoming",
										node: <UpcomingScheduled manifest={manifest} />,
									},
								...pluginCells(mainWidgets),
								role >= ROLE_CONTRIBUTOR && {
									key: "insights",
									testId: "dashboard-work-insights",
									weight: 2,
									node: (
										<ContentInsights
											card
											showCalendar={!manifest.admin?.hiddenNavItems?.includes("calendar")}
										/>
									),
								},
								role >= ROLE_CONTRIBUTOR &&
									!!manifest.multiSite &&
									compareCompanies && {
										key: "company-insights",
										weight: 2,
										node: <CompanyInsights />,
									},
							]}
						/>
					</>
				)}
			</div>
		</div>
	);
}

/** Plugin widgets as dashboard cards: half and full widgets ask for as much room as a list. */
function pluginCells(list: DashboardWidget[]): DashboardGridCell[] {
	return list.map((widget) => ({
		key: `plugin:${widget.pluginId}:${widget.id}`,
		weight: widget.size === "third" ? 1 : 2,
		node: <PluginWidgetCard widget={widget} />,
	}));
}

interface DashboardGridCell {
	key: string;
	node: React.ReactNode;
	/** How much of a column the card asks for: 2 for lists, 1 for summaries. */
	weight?: number;
	/** The card's minimum height in rem, when its key content needs more than the usual 11rem. */
	minRem?: number;
	testId?: string;
}

/**
 * Lists share what a column has left; summaries keep their size if they can. From 28rem no card
 * gets less than its minimum height (header and about three rows): the grid holds only as many
 * cards as fit at that height, so nothing is squashed or clipped.
 */
const LIST_CELL_CLASSES = "flex-[1_1_0]";
const SUMMARY_CELL_CLASSES = "flex-[0_1_auto]";

/** Needs attention keeps room for its message and its three counts. */
const NEEDS_ATTENTION_MIN_REM = 17;
/** Site health keeps room for all five checks, so none is hidden behind a scroll. */
const SITE_HEALTH_MIN_REM = 17;

/** Container widths, in rem, from which the dashboard has two and three columns. */
const TWO_COLUMNS_REM = 28;
const THREE_COLUMNS_REM = 56;
/** The gap between cards (gap-4). */
const GAP_REM = 1;
/** At most this many cards share a column, however tall the screen. */
export const MAX_CARDS_PER_COLUMN = 3;
/** The room the page tabs take above the grid, with their gap. */
const PAGE_TABS_REM = 3.5;

interface GridSize {
	columns: number;
	/** The height, in rem, the grid has under the greeting. */
	heightRem: number;
}

/** How many columns of cards fit the element's width, and how tall it is. */
function useGridSize(ref: React.RefObject<HTMLElement | null>): GridSize {
	const [size, setSize] = React.useState<GridSize>({ columns: 1, heightRem: 0 });
	React.useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const update = () => {
			const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
			const width = element.clientWidth / rem;
			const columns = width >= THREE_COLUMNS_REM ? 3 : width >= TWO_COLUMNS_REM ? 2 : 1;
			const heightRem = Math.round((element.clientHeight / rem) * 4) / 4;
			setSize((current) =>
				current.columns === columns && current.heightRem === heightRem
					? current
					: { columns, heightRem },
			);
		};
		update();
		const observer = new ResizeObserver(update);
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return size;
}

/** A card's minimum height, in rem. */
function minHeightOf(cell: { minRem?: number }): number {
	return Math.max(cell.minRem ?? DASHBOARD_CARD_MIN_HEIGHT_REM, DASHBOARD_CARD_MIN_HEIGHT_REM);
}

/**
 * Places cards, in priority order, in `columns` columns of `heightRem`: each card goes to the column
 * that has asked for the least so far among those with room for its minimum height (and fewer than
 * three cards). Returns the columns and how many cards fit; the first card that fits nowhere ends
 * the page, so a card never shows before one of higher priority.
 */
export function placeCards<T extends { minRem?: number; weight?: number }>(
	cells: T[],
	columns: number,
	heightRem: number,
): { columns: T[][]; placed: number } {
	const result: T[][] = Array.from({ length: columns }, () => []);
	const used = Array.from<number>({ length: columns }).fill(0);
	const load = Array.from<number>({ length: columns }).fill(0);
	let placed = 0;
	for (const cell of cells) {
		const need = minHeightOf(cell);
		let index = -1;
		for (let i = 0; i < columns; i++) {
			if (result[i]!.length >= MAX_CARDS_PER_COLUMN) continue;
			const height = used[i]! + (result[i]!.length > 0 ? GAP_REM : 0) + need;
			// A card always fits an empty column; it scrolls inside itself if the screen is shorter.
			if (result[i]!.length > 0 && height > heightRem) continue;
			if (index === -1 || load[i]! < load[index]!) index = i;
		}
		if (index === -1) break;
		used[index]! += (result[index]!.length > 0 ? GAP_REM : 0) + need;
		load[index]! += cell.weight ?? 1;
		result[index]!.push(cell);
		placed++;
	}
	return { columns: result, placed };
}

/**
 * Splits the cards, in priority order, into pages whose cards all get their minimum height. On
 * phones (one column) the dashboard itself is the region that scrolls, so every card is on the
 * first page.
 */
export function dashboardPages<T extends { minRem?: number; weight?: number }>(
	cells: T[],
	{ columns, heightRem }: GridSize,
): T[][][] {
	if (columns <= 1) return [[cells]];
	const all = placeCards(cells, columns, heightRem);
	if (all.placed === cells.length) return [all.columns];
	// With more than one page, the page tabs take some of the height.
	const height = heightRem - PAGE_TABS_REM;
	const pages: T[][][] = [];
	let rest = cells;
	while (rest.length > 0) {
		const page = placeCards(rest, columns, height);
		pages.push(page.columns);
		rest = rest.slice(Math.max(page.placed, 1));
	}
	return pages;
}

/**
 * The dashboard's cards in one column on phones, two from 28rem and three from 56rem. From 28rem
 * (two columns) the grid takes the height left under the greeting, and holds only as many cards as fit at their
 * minimum height, at most three to a column. The cards that don't fit, the last in priority order,
 * move to a "More" page with its own tab, so the window never scrolls and no card is squashed. In a
 * column, summaries keep their size while they fit, lists share the rest, the last card grows to the
 * column's end, and a card whose content is longer scrolls inside its body.
 */
function DashboardGrid({ cells }: { cells: Array<DashboardGridCell | false | null | undefined> }) {
	const { t } = useLingui();
	const ref = React.useRef<HTMLDivElement>(null);
	const size = useGridSize(ref);
	const visible = cells.filter((cell): cell is DashboardGridCell => !!cell);
	const pages = dashboardPages(visible, size);
	const [page, setPage] = React.useState(0);
	const current = Math.min(page, pages.length - 1);
	const columns = pages[current] ?? [];
	const cardCount = (index: number) =>
		pages[index]!.reduce((sum, column) => sum + column.length, 0);
	// With two or more columns the grid fits the screen; with one, the dashboard scrolls instead.
	const fitted = size.columns > 1;
	return (
		<div ref={ref} className={cn("flex flex-col gap-4", fitted && "min-h-0 flex-1")}>
			{pages.length > 1 && (
				<div data-testid="dashboard-pages" className="shrink-0">
					<Tabs
						value={String(current)}
						onValueChange={(value) => setPage(Number(value) || 0)}
						tabs={pages.map((_, index) => ({
							value: String(index),
							label:
								index === 0
									? t`Main`
									: pages.length === 2
										? t`More (${cardCount(index)})`
										: t`More ${index} (${cardCount(index)})`,
						}))}
						className="w-full max-w-full shrink-0 sm:w-fit"
						listClassName="w-full"
					/>
				</div>
			)}
			<div
				data-testid="dashboard-grid"
				data-columns={size.columns}
				data-page={current}
				data-pages={pages.length}
				className={cn("grid gap-4", fitted && "min-h-0 flex-1")}
				style={{ gridTemplateColumns: `repeat(${size.columns}, minmax(0, 1fr))` }}
			>
				{columns.map((column, index) => (
					<div key={index} className="flex min-h-0 min-w-0 flex-col gap-4">
						{column.map((cell, row) => (
							<div
								key={cell.key}
								data-testid={cell.testId}
								data-dashboard-card={cell.key}
								style={{ minHeight: `${minHeightOf(cell)}rem` }}
								className={cn(
									"flex min-w-0 flex-col",
									fitted && ((cell.weight ?? 1) > 1 ? LIST_CELL_CLASSES : SUMMARY_CELL_CLASSES),
									fitted && row === column.length - 1 && "grow",
								)}
							>
								{cell.node}
							</div>
						))}
					</div>
				))}
			</div>
		</div>
	);
}

const FORMS_PLUGIN_ID = "emdash-forms";

/**
 * The operations overview and the optional sources behind Needs attention, all
 * requested together. Sections the user's role can't see are never requested.
 */
function useOpsOverview(
	manifest: AdminManifest,
	user: { id?: string; role: number } | undefined,
	siteId: string | null,
) {
	const role = user?.role ?? 0;
	const userId = user?.id ?? null;
	const visitKey = userId ? lastVisitKey(userId, siteId) : null;
	const since = React.useMemo(() => (visitKey ? readLastVisit(visitKey) : null), [visitKey]);
	React.useEffect(() => {
		if (visitKey) writeLastVisit(visitKey, new Date());
	}, [visitKey]);

	const enabled = role >= ROLE_CONTRIBUTOR && user !== undefined;
	const overview = useQuery({
		queryKey: ["dashboard-overview", siteId, since],
		queryFn: () => fetchDashboardOverview(since),
		enabled,
		refetchOnWindowFocus: true,
	});
	const reviews = useQuery({
		queryKey: ["dashboard", "reviews"],
		queryFn: fetchReviewSummary,
		enabled:
			enabled && DASHBOARD_FEATURES.reviews && hasAdminPermission(user, "content:read_drafts"),
		retry: false,
	});
	const unread = useQuery({
		queryKey: ["dashboard", "notifications"],
		queryFn: fetchUnreadSummary,
		enabled: enabled && DASHBOARD_FEATURES.notifications,
		retry: false,
	});
	const formsPlugin = manifest.plugins?.[FORMS_PLUGIN_ID];
	return {
		overview,
		reviews: reviews.data ?? null,
		unread: unread.data ?? null,
		showHealth: hasAdminPermission(user, "settings:manage"),
		showLeads:
			hasAdminPermission(user, "plugins:read") &&
			formsPlugin !== undefined &&
			formsPlugin.enabled !== false,
		showActivity: hasAdminPermission(user, "content:edit_any"),
	};
}

/**
 * Expands a list that shows only its first `previewCount` rows, then moves focus to the first
 * revealed row, because the "Show more" button that had focus unmounts.
 */
function useRevealAll(previewCount: number) {
	const [showAll, setShowAll] = React.useState(false);
	const listRef = React.useRef<HTMLUListElement>(null);
	const focusRevealed = React.useRef(false);

	React.useEffect(() => {
		if (!showAll || !focusRevealed.current) return;
		focusRevealed.current = false;
		listRef.current?.children[previewCount]?.querySelector<HTMLElement>("a, button")?.focus();
	}, [showAll, previewCount]);

	const revealAll = () => {
		focusRevealed.current = true;
		setShowAll(true);
	};

	return { showAll, revealAll, listRef };
}

function SchedulerWarning({
	stats,
	canDismissPolicy,
}: {
	stats: DashboardStats;
	canDismissPolicy: boolean;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const {
		showAll: showAllRejections,
		revealAll: revealAllRejections,
		listRef: rejectionListRef,
	} = useRevealAll(REJECTION_PREVIEW_COUNT);
	const dismissMutation = useMutation({
		mutationFn: ({
			collection,
			id,
			revision,
		}: {
			collection: string;
			id: string;
			revision: string;
		}) => dismissScheduledPolicyRejection(collection, id, revision),
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: ["dashboard-stats"] });
		},
	});
	const policyRejected = stats.policyRejectedScheduled ?? 0;
	const policyRejections = stats.policyRejections ?? [];
	const overdueCount = stats.collections.reduce(
		(sum, collection) => sum + (collection.overdueScheduled ?? 0),
		0,
	);
	const schedulerNeedsAttention =
		overdueCount > 0 &&
		stats.schedulerHealth !== undefined &&
		stats.schedulerHealth.status !== "healthy";
	if (policyRejected === 0 && !schedulerNeedsAttention) return null;

	const visibleRejections = showAllRejections
		? policyRejections
		: policyRejections.slice(0, REJECTION_PREVIEW_COUNT);
	const hiddenRejectionCount = policyRejections.length - visibleRejections.length;

	const schedulerDescription = schedulerNeedsAttention
		? stats.schedulerHealth!.status === "unknown"
			? plural(overdueCount, {
					one: "One scheduled item is overdue, but no scheduler run has completed. Run `npx emdash doctor` and verify the deployed Cron Trigger.",
					other:
						"# scheduled items are overdue, but no scheduler run has completed. Run `npx emdash doctor` and verify the deployed Cron Trigger.",
				})
			: plural(overdueCount, {
					one: "One scheduled item is overdue and the scheduler heartbeat is stale. Run `npx emdash doctor` and verify the deployed Cron Trigger.",
					other:
						"# scheduled items are overdue and the scheduler heartbeat is stale. Run `npx emdash doctor` and verify the deployed Cron Trigger.",
				})
		: "";

	return (
		<div className="space-y-3">
			{policyRejected > 0 && (
				<div className="space-y-2">
					<Banner
						variant="alert"
						title={t`Scheduled content was not published`}
						description={plural(policyRejected, {
							one: "Open the affected entry, fix the reason shown, and schedule it again. A successful schedule or publish clears this notice.",
							other:
								"Open the affected entries, fix the reasons shown, and schedule them again. A successful schedule or publish clears each notice.",
						})}
						role="alert"
					/>
					{policyRejections.length > 0 && (
						<LayerCard>
							<LayerCard.Primary className="gap-0 p-0">
								<ul ref={rejectionListRef} className="divide-y divide-kumo-line">
									{visibleRejections.map((rejection) => (
										<li
											key={`${rejection.collection}:${rejection.id}`}
											className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
										>
											<div className="min-w-0">
												<Link
													to="/content/$collection/$id"
													params={{ collection: rejection.collection, id: rejection.id }}
													className="font-medium wrap-anywhere text-kumo-brand hover:underline"
												>
													<bdi dir="ltr">
														{rejection.collection}/{rejection.id}
													</bdi>
												</Link>
												<p dir="auto" className="mt-1 text-pretty text-kumo-subtle">
													{rejection.reason}
												</p>
											</div>
											{canDismissPolicy && (
												<Button
													variant="secondary"
													size="sm"
													className="shrink-0 self-start"
													disabled={dismissMutation.isPending}
													onClick={() =>
														dismissMutation.mutate({
															collection: rejection.collection,
															id: rejection.id,
															revision: rejection._rev,
														})
													}
												>
													{t`Dismiss`}
												</Button>
											)}
										</li>
									))}
									{hiddenRejectionCount > 0 && (
										<li className="px-2 py-1.5">
											<Button variant="ghost" size="sm" onClick={revealAllRejections}>
												{plural(hiddenRejectionCount, {
													one: "Show # more entry",
													other: "Show # more entries",
												})}
											</Button>
										</li>
									)}
								</ul>
							</LayerCard.Primary>
						</LayerCard>
					)}
					{hiddenRejectionCount === 0 && policyRejected > policyRejections.length && (
						<p className="text-sm text-kumo-subtle">
							{plural(policyRejected - policyRejections.length, {
								one: "One more entry is not shown.",
								other: "# more entries are not shown.",
							})}
						</p>
					)}
					{dismissMutation.isError && (
						<p className="text-sm text-kumo-danger" role="alert">
							{getMutationError(dismissMutation.error) ??
								t`Failed to dismiss scheduled publication rejection`}
						</p>
					)}
				</div>
			)}
			{schedulerNeedsAttention && (
				<Banner
					variant="alert"
					title={t`Scheduled publishing needs attention`}
					description={schedulerDescription}
					role="alert"
				/>
			)}
		</div>
	);
}

function readSiteImportHintDismissed(): boolean {
	try {
		return window.localStorage.getItem(SITE_IMPORT_HINT_DISMISSED_KEY) === "1";
	} catch {
		return false;
	}
}

function SiteImportHint({ stats }: { stats: DashboardStats }) {
	const { t } = useLingui();
	const [dismissed, setDismissed] = React.useState(readSiteImportHintDismissed);
	// Any content or media rules out an import, so only ask the server when the
	// counts already loaded for the dashboard leave it possible.
	const mayBeEmpty =
		stats.mediaCount === 0 && stats.collections.every((collection) => collection.total === 0);
	const { data: capabilities } = useQuery({
		queryKey: TRANSFER_CAPABILITIES_QUERY_KEY,
		queryFn: fetchTransferCapabilities,
		enabled: !dismissed && mayBeEmpty,
	});

	if (dismissed || !mayBeEmpty || !capabilities?.portableDomain.empty) return null;

	const dismiss = () => {
		setDismissed(true);
		try {
			window.localStorage.setItem(SITE_IMPORT_HINT_DISMISSED_KEY, "1");
		} catch {
			// Without storage the hint stays hidden until the next page load.
		}
	};

	return (
		<Banner
			variant="secondary"
			icon={<FileArrowUp aria-hidden="true" />}
			title={t`Moving from another EmDash site?`}
			description={t`This site has no content yet, so you can import a .emdash package exported from another EmDash site.`}
			action={
				<div className="flex items-center gap-1">
					<RouterLinkButton
						to="/settings/transfer"
						search={{ start: "import" }}
						variant="secondary"
						size="sm"
					>
						{t`Import a site package`}
					</RouterLinkButton>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						shape="square"
						onClick={dismiss}
						aria-label={t`Dismiss import suggestion`}
					>
						<X className="h-4 w-4" aria-hidden="true" />
					</Button>
				</div>
			}
		/>
	);
}

function DashboardDataError() {
	const { t } = useLingui();

	return (
		<Banner
			variant="error"
			title={t`Could not load dashboard data`}
			description={t`Refresh the page or try again.`}
		/>
	);
}

function DashboardCardHeading({ children }: { children: React.ReactNode }) {
	return (
		<LayerCard.Secondary>
			<h2>{children}</h2>
		</LayerCard.Secondary>
	);
}

function LandingPageCard({ manifest }: { manifest: AdminManifest }) {
	const { t } = useLingui();
	const landingPage = useLandingPage(manifest);
	if (landingPage?.kind !== "entry") return null;
	const { collection, entry, locale } = landingPage;
	const title = getEntryTitle(entry, manifest.collections[collection]?.titleField);

	return (
		<LayerCard>
			<LayerCard.Primary className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="flex min-w-0 items-center gap-3 px-3">
					<House className="size-5 shrink-0 text-kumo-subtle" aria-hidden="true" />
					<div className="grid min-w-0 gap-0.5">
						<h2 className="text-base font-medium leading-5">{t`Landing page`}</h2>
						<p className="flex min-w-0 items-center gap-2 text-sm text-kumo-subtle">
							<span className="truncate">{title}</span>
							{locale && <Badge variant="secondary">{locale.toUpperCase()}</Badge>}
						</p>
					</div>
				</div>
				<RouterLinkButton
					to="/content/$collection/$id"
					params={{ collection, id: entry.id }}
					search={locale ? { locale } : {}}
					variant="secondary"
					icon={<PencilSimple aria-hidden="true" />}
					className="shrink-0 self-start sm:self-auto"
				>
					{t`Edit landing page`}
				</RouterLinkButton>
			</LayerCard.Primary>
		</LayerCard>
	);
}

// --- Quick actions ---

function QuickActions({ manifest }: { manifest: AdminManifest }) {
	const { t } = useLingui();
	const { data: user } = useCurrentUser();
	const collections = hasAdminPermission(user, "content:create")
		? visibleCollectionEntries(manifest.collections).filter(
				([, config]) => config.quickCreate !== false,
			)
		: [];
	const canUpload = hasAdminPermission(user, "media:upload");

	const overflowing = collections.length > QUICK_ACTION_BUTTON_LIMIT;
	const inlineCount = overflowing ? QUICK_ACTION_BUTTON_LIMIT - 1 : collections.length;
	const inlineCollections = collections.slice(0, inlineCount);
	const menuCollections = collections.slice(inlineCount);

	return (
		<div className="flex flex-wrap items-center gap-2">
			{inlineCollections.map(([slug, config]) => (
				<RouterLinkButton
					key={slug}
					to="/content/$collection/new"
					params={{ collection: slug }}
					search={{ locale: undefined }}
					variant="secondary"
					icon={<Plus aria-hidden="true" />}
				>
					{config.labelSingular ?? config.label}
				</RouterLinkButton>
			))}
			{menuCollections.length > 0 && (
				<DropdownMenu>
					<DropdownMenu.Trigger
						render={
							<Button variant="secondary">
								{t`More`}
								<CaretDown className="size-3.5" aria-hidden="true" />
							</Button>
						}
					/>
					<DropdownMenu.Content align="end" className="min-w-52">
						<DropdownMenu.Group>
							<DropdownMenu.Label className="text-xs font-medium text-kumo-subtle">
								{t`New entry`}
							</DropdownMenu.Label>
							{menuCollections.map(([slug, config]) => {
								const Icon = getCollectionNavIcon(slug, config.icon);
								return (
									<DropdownMenu.LinkItem
										key={slug}
										closeOnClick
										icon={
											<NavIcon icon={Icon} className="size-4 text-kumo-subtle" isActive={false} />
										}
										render={
											<Link
												to="/content/$collection/new"
												params={{ collection: slug }}
												search={{ locale: undefined }}
											/>
										}
									>
										{config.labelSingular ?? config.label}
									</DropdownMenu.LinkItem>
								);
							})}
						</DropdownMenu.Group>
					</DropdownMenu.Content>
				</DropdownMenu>
			)}
			{canUpload && !manifest.admin?.hiddenNavItems?.includes("media") && (
				<RouterLinkButton to="/media" variant="secondary" icon={<Upload aria-hidden="true" />}>
					{t`Upload Media`}
				</RouterLinkButton>
			)}
		</div>
	);
}

// --- Summary metrics ---

function SummaryMetrics({
	stats,
	loading,
	linkCalendar,
}: {
	stats?: DashboardStats;
	loading: boolean;
	/** Link the Scheduled count to the calendar, for roles that can open it. */
	linkCalendar: boolean;
}) {
	const { t, i18n } = useLingui();

	if (!loading && !stats) return null;

	let metrics: Array<{ label: string; value: number; calendar?: boolean }> = [];
	if (stats) {
		const totalDrafts = stats.collections.reduce((sum, c) => sum + c.draft, 0);
		const totalScheduled = stats.collections.reduce((sum, c) => sum + c.scheduled, 0);
		metrics = [
			{
				label: plural(totalDrafts, { one: "Draft", other: "Drafts" }),
				value: totalDrafts,
			},
			...(totalScheduled > 0
				? [
						{
							label: plural(totalScheduled, { one: "Scheduled", other: "Scheduled" }),
							value: totalScheduled,
							calendar: linkCalendar,
						},
					]
				: []),
			...(stats.mediaCount === undefined
				? []
				: [
						{
							label: plural(stats.mediaCount, { one: "Media file", other: "Media files" }),
							value: stats.mediaCount,
						},
					]),
			...(stats.userCount === undefined
				? []
				: [
						{
							label: plural(stats.userCount, { one: "User", other: "Users" }),
							value: stats.userCount,
						},
					]),
		];
	}

	return (
		<LayerCard className={DASHBOARD_CARD_CLASSES}>
			<DashboardCardHeading>{t`Overview`}</DashboardCardHeading>
			<LayerCard.Primary
				className={cn("p-0", DASHBOARD_CARD_BODY_CLASSES)}
				{...dashboardCardBodyProps({ "aria-label": t`Overview` })}
			>
				{loading ? (
					<div className={METRIC_GRID_CLASSES}>
						{[1, 2, 3].map((i) => (
							<div key={i} className={METRIC_CELL_CLASSES}>
								<SkeletonLine minWidth={45} maxWidth={70} />
								<SkeletonLine minWidth={20} maxWidth={35} />
							</div>
						))}
					</div>
				) : (
					<dl className={METRIC_GRID_CLASSES}>
						{metrics.map((metric) => (
							<div
								key={metric.label}
								data-testid="dashboard-metric"
								className={METRIC_CELL_CLASSES}
							>
								<dt className="text-kumo-subtle">
									{metric.calendar ? (
										<Link
											to="/calendar"
											className="group inline-flex items-center gap-1 rounded-sm hover:text-kumo-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand"
										>
											{metric.label}
											<ArrowNext
												aria-hidden="true"
												className="size-3.5 opacity-60 transition-opacity group-hover:opacity-100 motion-reduce:transition-none"
											/>
										</Link>
									) : (
										metric.label
									)}
								</dt>
								<dd
									data-testid="dashboard-metric-value"
									className="text-2xl leading-tight font-semibold tabular-nums"
								>
									{i18n.number(metric.value)}
								</dd>
							</div>
						))}
					</dl>
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}

const METRIC_GRID_CLASSES =
	"grid divide-y divide-kumo-line sm:auto-cols-fr sm:grid-flow-col sm:divide-x sm:divide-y-0";

const METRIC_CELL_CLASSES =
	"flex items-center justify-between gap-3 px-4 py-3 sm:flex-col sm:items-start sm:justify-start sm:gap-3 sm:py-4";

const ROW_INTERACTION_CLASSES =
	"outline-none hover:bg-emdash-hover focus-visible:bg-emdash-hover focus-visible:ring-2 focus-visible:ring-kumo-focus focus-visible:ring-inset";

const LIST_ROW_CLASSES = `flex h-11 items-center justify-between gap-3 px-4 ${ROW_INTERACTION_CLASSES}`;

function SkeletonRows({ count }: { count: number }) {
	return (
		<div className="space-y-3 p-4">
			{Array.from({ length: count }, (_, i) => (
				<SkeletonLine key={i} blockHeight={24} minWidth={65} maxWidth={95} />
			))}
		</div>
	);
}

// --- Collection list with counts ---

function CollectionList({
	collections,
	manifest,
	loading,
}: {
	collections: CollectionStats[];
	manifest: AdminManifest;
	loading: boolean;
}) {
	const { t } = useLingui();
	const { showAll, revealAll, listRef } = useRevealAll(COLLECTION_PREVIEW_COUNT);
	const visibleCollections = collections.filter((col) => !manifest.collections[col.slug]?.hidden);
	const shownCollections =
		showAll || visibleCollections.length <= COLLECTION_COLLAPSE_AFTER
			? visibleCollections
			: visibleCollections.slice(0, COLLECTION_PREVIEW_COUNT);
	const hiddenCount = visibleCollections.length - shownCollections.length;

	return (
		<LayerCard className={DASHBOARD_CARD_CLASSES}>
			<DashboardCardHeading>{t`Content`}</DashboardCardHeading>
			<LayerCard.Primary
				className={cn("gap-0 p-0", DASHBOARD_CARD_BODY_CLASSES)}
				{...dashboardCardBodyProps({ "aria-label": t`Content` })}
			>
				{loading ? (
					<SkeletonRows count={3} />
				) : visibleCollections.length === 0 ? (
					<p className="px-4 py-3 text-pretty text-kumo-subtle">{t`No collections configured`}</p>
				) : (
					<ul ref={listRef} className="divide-y divide-kumo-line">
						{shownCollections.map((col) => {
							const config = manifest.collections[col.slug];
							const label = config?.label ?? col.label;
							return (
								<li key={col.slug}>
									<Link
										to="/content/$collection"
										params={{ collection: col.slug }}
										search={{ locale: undefined }}
										className={LIST_ROW_CLASSES}
									>
										<span dir="auto" title={label} className="truncate font-medium">
											{label}
										</span>
										<span className="flex shrink-0 items-center gap-3 text-kumo-subtle tabular-nums">
											{col.total === 0 ? (
												t`No entries`
											) : (
												<>
													<StatusCount
														state="published"
														count={col.published}
														label={t`Published`}
													/>
													<StatusCount state="draft" count={col.draft} label={t`Drafts`} />
												</>
											)}
										</span>
									</Link>
								</li>
							);
						})}
						{hiddenCount > 0 && (
							<li className="px-2 py-1.5">
								<Button variant="ghost" size="sm" onClick={revealAll}>
									{plural(hiddenCount, {
										one: "Show # more collection",
										other: "Show # more collections",
									})}
								</Button>
							</li>
						)}
					</ul>
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}

function StatusCount({
	state,
	count,
	label,
}: {
	state: ContentStatusState;
	count: number;
	label: string;
}) {
	const { i18n } = useLingui();
	if (count === 0) return null;
	return (
		<span className="inline-flex items-center gap-1">
			<ContentStatusIcon state={state} decorative />
			<span className="sr-only">{label}</span>
			{i18n.number(count)}
		</span>
	);
}

// --- Upcoming scheduled publishing ---

const UPCOMING_LIMIT = 5;
const UPCOMING_WINDOW_DAYS = 61;

function UpcomingScheduled({ manifest }: { manifest: AdminManifest }) {
	const { t, i18n } = useLingui();
	const [range] = React.useState(() => {
		const from = new Date();
		const to = new Date(from.getTime() + UPCOMING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
		return { from: from.toISOString(), to: to.toISOString() };
	});
	const { data, isLoading, isError } = useQuery({
		queryKey: ["dashboard-upcoming-scheduled", range.from],
		queryFn: ({ signal }) => fetchCalendarPage(range, signal),
	});
	const items = (data?.items ?? [])
		.filter((entry) => entry.kind === "scheduled")
		.slice(0, UPCOMING_LIMIT);

	return (
		<LayerCard data-testid="dashboard-upcoming-scheduled" className={DASHBOARD_CARD_CLASSES}>
			<DashboardCardHeading>{t`Coming up`}</DashboardCardHeading>
			<LayerCard.Primary
				className={DASHBOARD_CARD_BODY_CLASSES}
				{...dashboardCardBodyProps({ "aria-label": t`Coming up` })}
			>
				{isLoading ? (
					<SkeletonRows count={3} />
				) : isError ? (
					<p className="px-3 text-sm leading-6 text-kumo-subtle">
						{t`Could not load the publishing calendar`}
					</p>
				) : items.length === 0 ? (
					<p className="px-3 text-sm leading-6 text-pretty text-kumo-subtle">
						{t`Nothing is due to publish in the next two months`}
					</p>
				) : (
					<div className="space-y-1">
						{items.map((entry) => (
							<Link
								key={`${entry.collection}-${entry.id}`}
								to="/content/$collection/$id"
								params={{ collection: entry.collection, id: entry.id }}
								className="flex items-center justify-between gap-2 rounded-md px-3 py-2 hover:bg-kumo-tint"
							>
								<div className="flex min-w-0 items-center gap-2">
									<ContentStatusIcon state="scheduled" className="shrink-0" />
									<span className="truncate text-base font-medium leading-5">
										{entry.title || t`Untitled`}
									</span>
									<span className="hidden shrink-0 text-xs leading-5 text-kumo-subtle sm:inline">
										{manifest.collections[entry.collection]?.label ?? entry.collection}
									</span>
								</div>
								<time
									dateTime={entry.at}
									className="shrink-0 text-xs leading-5 text-kumo-subtle tabular-nums"
								>
									<bdi>
										{formatDate(entry.at, i18n.locale, { dateStyle: "medium", timeStyle: "short" })}
									</bdi>
								</time>
							</Link>
						))}
					</div>
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}

// --- Recent activity ---

function RecentActivity({
	items,
	loading,
	multipleCollections,
}: {
	items: RecentItem[];
	loading: boolean;
	multipleCollections: boolean;
}) {
	const { t, i18n } = useLingui();
	const showCollection =
		multipleCollections || new Set(items.map((item) => item.collection)).size > 1;

	return (
		<LayerCard className={DASHBOARD_CARD_CLASSES}>
			<DashboardCardHeading>{t`Recent Activity`}</DashboardCardHeading>
			<LayerCard.Primary
				className={cn("@container gap-0 p-0", DASHBOARD_CARD_BODY_CLASSES)}
				{...dashboardCardBodyProps({ "aria-label": t`Recent Activity` })}
			>
				{loading ? (
					<SkeletonRows count={5} />
				) : items.length === 0 ? (
					<p className="px-4 py-3 text-pretty text-kumo-subtle">{t`No recent activity`}</p>
				) : (
					<ul
						className={cn(
							"grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 divide-y divide-kumo-line",
							showCollection && "@sm:grid-cols-[minmax(0,1fr)_auto_auto]",
						)}
					>
						{items.map((item) => {
							const title = item.title || item.slug || t`Untitled`;
							return (
								<li
									key={`${item.collection}-${item.id}`}
									className="col-span-full grid grid-cols-subgrid"
								>
									<Link
										to="/content/$collection/$id"
										params={{ collection: item.collection, id: item.id }}
										className={cn(
											"col-span-full grid h-11 grid-cols-subgrid items-center px-4",
											ROW_INTERACTION_CLASSES,
										)}
									>
										<span className="flex min-w-0 items-center gap-2.5">
											<StatusDot status={item.status} />
											<span dir="auto" title={title} className="truncate font-medium">
												{title}
											</span>
										</span>
										{showCollection && (
											<span
												dir="auto"
												title={item.collectionLabel}
												className="hidden max-w-40 truncate text-kumo-subtle @sm:block"
											>
												{item.collectionLabel}
											</span>
										)}
										<span
											data-testid="activity-time"
											className="text-end whitespace-nowrap text-kumo-subtle tabular-nums"
										>
											<bdi>{formatRelativeTime(item.updatedAt, i18n.locale)}</bdi>
										</span>
									</Link>
								</li>
							);
						})}
					</ul>
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}

function StatusDot({ status }: { status: string }) {
	const { t } = useLingui();
	const state = Object.hasOwn(DASHBOARD_STATUS_STATES, status)
		? DASHBOARD_STATUS_STATES[status]
		: undefined;

	return state ? (
		<ContentStatusIcon state={state} className="shrink-0" />
	) : (
		<span
			className="h-3.5 w-3.5 shrink-0 rounded-full bg-kumo-fill"
			role="img"
			aria-label={t`Status: ${status}`}
		/>
	);
}

// --- Plugin widgets ---

interface DashboardWidget {
	id: string;
	pluginId: string;
	title?: string;
	size?: "full" | "half" | "third";
}

function dashboardWidgets(manifest: AdminManifest): DashboardWidget[] {
	const widgets: DashboardWidget[] = [];

	for (const [pluginId, plugin] of Object.entries(manifest.plugins || {})) {
		if (plugin.enabled === false) continue;

		if ("dashboardWidgets" in plugin && Array.isArray(plugin.dashboardWidgets)) {
			for (const widget of plugin.dashboardWidgets) {
				widgets.push({
					id: widget.id,
					pluginId,
					title: widget.title,
					size: widget.size,
				});
			}
		}
	}

	return widgets;
}

function PluginWidgetCard({
	widget,
}: {
	widget: { id: string; pluginId: string; title?: string; size?: string };
}) {
	const { i18n } = useLingui();
	const WidgetComponent = usePluginWidget(widget.pluginId, widget.id);
	const title = resolvePluginWidgetTitle(
		widget.title,
		widget.id,
		declaredLabelTranslator(i18n, (id) => i18n._(id)),
	);

	return (
		<LayerCard className={DASHBOARD_CARD_CLASSES}>
			<DashboardCardHeading>{title}</DashboardCardHeading>
			<LayerCard.Primary
				className={DASHBOARD_CARD_BODY_CLASSES}
				{...dashboardCardBodyProps({ "aria-label": title })}
			>
				{WidgetComponent ? (
					<WidgetComponent />
				) : (
					<SandboxedPluginWidget pluginId={widget.pluginId} widgetId={widget.id} />
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}
