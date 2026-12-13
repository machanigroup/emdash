/**
 * "For me": what needs the signed-in person's attention. On the shared admin
 * of a multi-site deployment, every site they belong to; otherwise this site.
 */

import { Banner, Button, Loader, Tabs } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowRight, At, CheckCircle, FileText, SealCheck } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import * as React from "react";

import { fetchManifest } from "../../lib/api";
import type { NotificationItem } from "../../lib/api/notifications.js";
import {
	fetchForMe,
	siteAdminHref,
	type ForMeDraft,
	type ForMeGroup,
	type ForMeSiteRef,
	type ReviewWaiting,
	type TaskItem,
	type TaskStatus,
} from "../../lib/api/tasks.js";
import { formatRelativeTime } from "../../lib/utils.js";
import { UserAvatar } from "../UserAvatar.js";
import { TaskRow } from "./TaskRow.js";

export type ForMeTab = "tasks" | "mentions" | "reviews" | "drafts";

export interface ForMeSearch {
	tab?: ForMeTab;
	tasks?: TaskStatus;
	task?: string;
}

const TABS: readonly ForMeTab[] = ["tasks", "mentions", "reviews", "drafts"];
const PAGE_SIZE = 20;

export function parseForMeSearch(search: Record<string, unknown>): ForMeSearch {
	const tab = TABS.find((value) => value === search.tab);
	return {
		...(tab ? { tab } : {}),
		...(search.tasks === "done" ? { tasks: "done" as const } : {}),
		...(typeof search.task === "string" && search.task ? { task: search.task } : {}),
	};
}

interface Sited<T> {
	site: ForMeSiteRef | null;
	item: T;
}

function collect<T>(
	groups: ForMeGroup[],
	pick: (group: NonNullable<ForMeGroup["data"]>) => T[],
): Sited<T>[] {
	return groups.flatMap((group) =>
		group.data ? pick(group.data).map((item) => ({ site: group.site, item })) : [],
	);
}

const NO_DUE = "9999-12-31";

function tabLabel(label: string, count: number): string {
	return count > 0 ? `${label} (${count})` : label;
}

function byDue(a: Sited<TaskItem>, b: Sited<TaskItem>): number {
	return (
		(a.item.dueDate ?? NO_DUE).localeCompare(b.item.dueDate ?? NO_DUE) ||
		a.item.title.localeCompare(b.item.title)
	);
}

function byCompleted(a: Sited<TaskItem>, b: Sited<TaskItem>): number {
	return (b.item.completedAt ?? "").localeCompare(a.item.completedAt ?? "");
}

function usePage<T>(items: T[], resetKey: string) {
	const [page, setPage] = React.useState(1);
	React.useEffect(() => setPage(1), [resetKey]);
	const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
	const current = Math.min(page, pageCount);
	return {
		items: items.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
		page: current,
		pageCount,
		setPage,
	};
}

function Pager({
	page,
	pageCount,
	setPage,
}: {
	page: number;
	pageCount: number;
	setPage: (page: number) => void;
}) {
	const { t } = useLingui();
	if (pageCount <= 1) return null;
	return (
		<nav
			aria-label={t`Pages`}
			className="flex items-center justify-end gap-2 border-t border-kumo-line px-4 py-2 text-sm"
		>
			<span className="text-kumo-subtle tabular-nums">{t`Page ${page} of ${pageCount}`}</span>
			<Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
				{t`Previous`}
			</Button>
			<Button
				size="sm"
				variant="secondary"
				disabled={page >= pageCount}
				onClick={() => setPage(page + 1)}
			>
				{t`Next`}
			</Button>
		</nav>
	);
}

/** The review tab's way to the full "Needs my review" page on this site. */
function ReviewQueueLink() {
	const { t } = useLingui();
	return (
		<div className="flex justify-end border-t border-kumo-line px-4 py-2">
			<Link
				to="/reviews"
				className="inline-flex items-center gap-1 text-sm font-medium text-kumo-link hover:underline"
			>
				{t`Open Needs my review`}
				<ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
			</Link>
		</div>
	);
}

function EmptyState({ icon, text }: { icon: React.ReactNode; text: string }) {
	return (
		<div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
			{icon}
			<p className="text-sm text-kumo-subtle">{text}</p>
		</div>
	);
}

/** A link to an entry: inside this admin, or on another site of the shared admin. */
function EntryLink({
	site,
	currentSiteId,
	collection,
	id,
	locale,
	thread,
	className,
	children,
}: {
	site: ForMeSiteRef | null;
	currentSiteId: string | null;
	collection: string;
	id: string;
	locale?: string | null;
	thread?: string | null;
	className?: string;
	children: React.ReactNode;
}) {
	if (site && site.id !== currentSiteId) {
		const path = `/content/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`;
		const href = new URL(siteAdminHref(path, site.id), window.location.origin);
		if (locale) href.searchParams.set("locale", locale);
		if (thread) href.searchParams.set("thread", thread);
		return (
			<a href={`${href.pathname}${href.search}`} className={className}>
				{children}
			</a>
		);
	}
	return (
		<Link
			to="/content/$collection/$id"
			params={{ collection, id }}
			search={{ ...(locale ? { locale } : {}), ...(thread ? { thread } : {}) }}
			className={className}
		>
			{children}
		</Link>
	);
}

const ROW_LINK =
	"flex items-start gap-3 px-4 py-3 no-underline hover:bg-kumo-tint focus-visible:bg-kumo-tint";

function SiteLabel({
	site,
	currentSiteId,
}: {
	site: ForMeSiteRef | null;
	currentSiteId: string | null;
}) {
	if (!site || site.id === currentSiteId) return null;
	return <span className="font-medium text-kumo-default">{site.name}</span>;
}

function MentionRow({
	entry,
	currentSiteId,
}: {
	entry: Sited<NotificationItem>;
	currentSiteId: string | null;
}) {
	const { t, i18n } = useLingui();
	const { item, site } = entry;
	const who = item.actor?.name?.trim() || t`Someone`;
	const body = (
		<>
			<UserAvatar user={item.actor ?? { id: "system" }} size={24} />
			<span className="grid min-w-0 flex-1 gap-0.5">
				<span dir="auto" className="text-sm wrap-anywhere">
					{t`${who} mentioned you on ${item.subject}`}
				</span>
				{item.excerpt && (
					<span dir="auto" className="line-clamp-2 text-sm text-kumo-subtle wrap-anywhere">
						{item.excerpt}
					</span>
				)}
				<span className="flex flex-wrap gap-x-3 text-xs text-kumo-subtle">
					<SiteLabel site={site} currentSiteId={currentSiteId} />
					<bdi>{formatRelativeTime(item.createdAt, i18n.locale)}</bdi>
				</span>
			</span>
		</>
	);
	return (
		<li>
			{item.collection && item.entryId ? (
				<EntryLink
					site={site}
					currentSiteId={currentSiteId}
					collection={item.collection}
					id={item.entryId}
					thread={item.threadId}
					className={ROW_LINK}
				>
					{body}
				</EntryLink>
			) : (
				<div className={ROW_LINK}>{body}</div>
			)}
		</li>
	);
}

function ReviewRow({
	entry,
	currentSiteId,
}: {
	entry: Sited<ReviewWaiting>;
	currentSiteId: string | null;
}) {
	const { t, i18n } = useLingui();
	const { item, site } = entry;
	const who = item.submittedBy?.name?.trim() || t`Someone`;
	return (
		<li>
			<EntryLink
				site={site}
				currentSiteId={currentSiteId}
				collection={item.collection}
				id={item.entryId}
				locale={item.locale}
				className={ROW_LINK}
			>
				<SealCheck className="mt-0.5 size-5 shrink-0 text-kumo-subtle" aria-hidden="true" />
				<span className="grid min-w-0 flex-1 gap-0.5">
					<span dir="auto" className="truncate font-medium">
						{item.title}
					</span>
					<span className="flex flex-wrap gap-x-3 text-xs text-kumo-subtle">
						<SiteLabel site={site} currentSiteId={currentSiteId} />
						<span>{t`Submitted by ${who}`}</span>
						<bdi>{formatRelativeTime(item.submittedAt, i18n.locale)}</bdi>
						<span className="tabular-nums">{t`${item.approvals} of ${item.required} approvals`}</span>
					</span>
				</span>
			</EntryLink>
		</li>
	);
}

function DraftRow({
	entry,
	currentSiteId,
}: {
	entry: Sited<ForMeDraft>;
	currentSiteId: string | null;
}) {
	const { t, i18n } = useLingui();
	const { item, site } = entry;
	return (
		<li>
			<EntryLink
				site={site}
				currentSiteId={currentSiteId}
				collection={item.collection}
				id={item.id}
				locale={item.locale}
				className={ROW_LINK}
			>
				<FileText className="mt-0.5 size-5 shrink-0 text-kumo-subtle" aria-hidden="true" />
				<span className="grid min-w-0 flex-1 gap-0.5">
					<span dir="auto" className="truncate font-medium">
						{item.title}
					</span>
					<span className="flex flex-wrap gap-x-3 text-xs text-kumo-subtle">
						<SiteLabel site={site} currentSiteId={currentSiteId} />
						<span>{item.collectionLabel}</span>
						<span>{t`Saved ${formatRelativeTime(item.updatedAt, i18n.locale)}`}</span>
					</span>
				</span>
			</EntryLink>
		</li>
	);
}

/** Sites whose list was cut at the page limit, so the rest must be opened there. */
function MoreOnSites({
	groups,
	count,
}: {
	groups: ForMeGroup[];
	count: (data: NonNullable<ForMeGroup["data"]>) => [number, number];
}) {
	const { t } = useLingui();
	const cut = groups.filter((group) => {
		if (!group.data) return false;
		const [shown, total] = count(group.data);
		return total > shown;
	});
	if (cut.length === 0) return null;
	return (
		<p className="border-t border-kumo-line px-4 py-2 text-xs text-kumo-subtle">
			{cut
				.map((group) => {
					const [shown, total] = count(group.data!);
					const more = total - shown;
					return group.site ? t`${more} more on ${group.site.name}` : t`${more} more`;
				})
				.join(" · ")}
		</p>
	);
}

export function ForMePage() {
	const { t } = useLingui();
	const navigate = useNavigate();
	const search = useSearch({ strict: false }) as ForMeSearch;
	const tab: ForMeTab = search.tab ?? "tasks";
	const taskStatus: TaskStatus = search.tasks ?? "open";
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const acrossSites = Boolean(manifest?.multiSite);
	const currentSiteId = manifest?.multiSite?.siteId ?? null;
	const inbox = useQuery({
		queryKey: ["for-me", acrossSites, taskStatus],
		queryFn: () => fetchForMe(acrossSites, taskStatus),
		enabled: manifest !== undefined,
		refetchOnWindowFocus: true,
	});
	const groups = inbox.data ?? [];
	const unreadable = groups.filter((group) => !group.data && group.site);

	const tasks = collect(groups, (data) => data.tasks.items).toSorted(
		taskStatus === "open" ? byDue : byCompleted,
	);
	const mentions = collect(groups, (data) => data.mentions.items).toSorted((a, b) =>
		b.item.createdAt.localeCompare(a.item.createdAt),
	);
	const reviews = collect(groups, (data) => data.reviews?.items ?? []).toSorted((a, b) =>
		a.item.submittedAt.localeCompare(b.item.submittedAt),
	);
	const drafts = collect(groups, (data) => data.drafts.items).toSorted((a, b) =>
		b.item.updatedAt.localeCompare(a.item.updatedAt),
	);
	const total = (pick: (data: NonNullable<ForMeGroup["data"]>) => number) =>
		groups.reduce((sum, group) => sum + (group.data ? pick(group.data) : 0), 0);
	const reviewsEnabled = groups.some((group) => group.data?.reviews);
	const overdue = total((data) => data.tasks.overdue);

	const lists = {
		tasks: usePage(tasks, `tasks:${taskStatus}`),
		mentions: usePage(mentions, "mentions"),
		reviews: usePage(reviews, "reviews"),
		drafts: usePage(drafts, "drafts"),
	};

	const setSearch = (next: ForMeSearch) =>
		void navigate({ to: "/for-me", search: next, replace: true });

	React.useEffect(() => {
		if (!search.task || inbox.isLoading) return;
		document
			.querySelector(`[data-task-id="${CSS.escape(search.task)}"]`)
			?.scrollIntoView({ block: "center" });
	}, [search.task, inbox.isLoading]);

	return (
		<div className="flex flex-col gap-4 pb-6">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0">
					<h1 className="text-2xl font-semibold leading-tight text-balance">{t`For me`}</h1>
					<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{acrossSites
							? t`Tasks assigned to you, mentions, reviews waiting for you, and your drafts, on every site you work on.`
							: t`Tasks assigned to you, mentions, reviews waiting for you, and your drafts.`}
					</p>
				</div>
			</div>

			{/* The app header has New task, so the page doesn't repeat it. */}
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<Tabs
					value={tab}
					onValueChange={(value) =>
						setSearch({ ...search, tab: TABS.find((candidate) => candidate === value) ?? "tasks" })
					}
					tabs={[
						{
							value: "tasks",
							label: tabLabel(
								t`Tasks`,
								total((data) => (taskStatus === "open" ? data.tasks.total : 0)),
							),
						},
						{
							value: "mentions",
							label: tabLabel(
								t`Mentions`,
								total((data) => data.mentions.total),
							),
						},
						...(reviewsEnabled
							? [
									{
										value: "reviews",
										label: tabLabel(
											t`Reviews`,
											total((data) => data.reviews?.total ?? 0),
										),
									},
								]
							: []),
						{
							value: "drafts",
							label: tabLabel(
								t`Drafts`,
								total((data) => data.drafts.total),
							),
						},
					]}
					className="w-full max-w-full sm:w-fit"
					listClassName="w-full"
				/>

				{tab === "tasks" && (
					<div className="flex flex-wrap items-center gap-2">
						<Tabs
							variant="segmented"
							value={taskStatus}
							onValueChange={(value) =>
								setSearch({ ...search, tasks: value === "done" ? "done" : undefined })
							}
							tabs={[
								{ value: "open", label: t`Open` },
								{ value: "done", label: t`Done` },
							]}
						/>
						{taskStatus === "open" && overdue > 0 && (
							<span className="text-sm font-medium text-kumo-danger">{t`${overdue} overdue`}</span>
						)}
					</div>
				)}
			</div>

			{unreadable.length > 0 && (
				<Banner
					variant="alert"
					title={t`Some sites couldn't be read`}
					description={unreadable.map((group) => group.site!.name).join(", ")}
				/>
			)}

			<section
				aria-label={t`For me`}
				className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base"
			>
				{inbox.isLoading || !manifest ? (
					<div className="flex items-center gap-2 px-4 py-6 text-sm text-kumo-subtle" role="status">
						<Loader size="sm" />
						<span>{t`Loading...`}</span>
					</div>
				) : inbox.isError ? (
					<div className="p-4">
						<Banner
							variant="error"
							title={t`An error occurred`}
							description={inbox.error.message}
							role="alert"
						/>
					</div>
				) : tab === "tasks" ? (
					tasks.length === 0 ? (
						<EmptyState
							icon={<CheckCircle className="size-8 text-kumo-success" aria-hidden="true" />}
							text={taskStatus === "open" ? t`No open tasks for you.` : t`No done tasks yet.`}
						/>
					) : (
						<>
							<ul className="divide-y divide-kumo-line">
								{lists.tasks.items.map(({ item, site }) => (
									<TaskRow
										key={`${site?.id ?? ""}:${item.id}`}
										task={item}
										site={site}
										currentSiteId={currentSiteId}
										showAssignee={false}
										highlighted={search.task === item.id}
									/>
								))}
							</ul>
							<MoreOnSites
								groups={groups}
								count={(data) => [data.tasks.items.length, data.tasks.total]}
							/>
							<Pager {...lists.tasks} />
						</>
					)
				) : tab === "mentions" ? (
					mentions.length === 0 ? (
						<EmptyState
							icon={<At className="size-8 text-kumo-subtle" aria-hidden="true" />}
							text={t`No unread mentions.`}
						/>
					) : (
						<>
							<ul className="divide-y divide-kumo-line">
								{lists.mentions.items.map((entry) => (
									<MentionRow
										key={`${entry.site?.id ?? ""}:${entry.item.id}`}
										entry={entry}
										currentSiteId={currentSiteId}
									/>
								))}
							</ul>
							<MoreOnSites
								groups={groups}
								count={(data) => [data.mentions.items.length, data.mentions.total]}
							/>
							<Pager {...lists.mentions} />
						</>
					)
				) : tab === "reviews" ? (
					reviews.length === 0 ? (
						<>
							<EmptyState
								icon={<SealCheck className="size-8 text-kumo-success" aria-hidden="true" />}
								text={t`Nothing is waiting for your review.`}
							/>
							{!acrossSites && <ReviewQueueLink />}
						</>
					) : (
						<>
							<ul className="divide-y divide-kumo-line">
								{lists.reviews.items.map((entry) => (
									<ReviewRow
										key={`${entry.site?.id ?? ""}:${entry.item.collection}:${entry.item.entryId}`}
										entry={entry}
										currentSiteId={currentSiteId}
									/>
								))}
							</ul>
							<Pager {...lists.reviews} />
							{!acrossSites && <ReviewQueueLink />}
						</>
					)
				) : drafts.length === 0 ? (
					<EmptyState
						icon={<FileText className="size-8 text-kumo-subtle" aria-hidden="true" />}
						text={t`You have no drafts.`}
					/>
				) : (
					<>
						<ul className="divide-y divide-kumo-line">
							{lists.drafts.items.map((entry) => (
								<DraftRow
									key={`${entry.site?.id ?? ""}:${entry.item.collection}:${entry.item.id}`}
									entry={entry}
									currentSiteId={currentSiteId}
								/>
							))}
						</ul>
						<MoreOnSites
							groups={groups}
							count={(data) => [data.drafts.items.length, data.drafts.total]}
						/>
						<Pager {...lists.drafts} />
					</>
				)}
			</section>
		</div>
	);
}

export default ForMePage;
