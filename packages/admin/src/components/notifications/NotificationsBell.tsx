import { Button, Popover } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowRight, Bell, Checks } from "@phosphor-icons/react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import {
	fetchNotifications,
	fetchUnreadNotificationCount,
	markNotificationsRead,
	notificationsQueryKey,
	unreadNotificationsQueryKey,
	type NotificationItem,
} from "../../lib/api/notifications.js";
import { fetchReviewQueue, REVIEW_QUEUE_QUERY_KEY } from "../../lib/api/review.js";
import { cn, formatRelativeTime } from "../../lib/utils.js";
import { UserAvatar } from "../UserAvatar.js";

const POLL_INTERVAL_MS = 60_000;
const PAGE_SIZE = 20;
const MAX_BADGE = 99;

function useNotificationText(item: NotificationItem): React.ReactNode {
	const { t } = useLingui();
	const actor = item.actor?.name?.trim() || t`Someone`;
	const who = (
		<bdi className="font-semibold" dir="auto">
			{actor}
		</bdi>
	);
	const what = (
		<bdi className="font-semibold" dir="auto">
			{item.subject}
		</bdi>
	);
	if (item.kind === "mention") {
		return (
			<Trans>
				{who} mentioned you on {what}
			</Trans>
		);
	}
	if (item.kind === "reply") {
		return (
			<Trans>
				{who} replied on {what}
			</Trans>
		);
	}
	if (item.kind === "review_requested") {
		return (
			<Trans>
				{who} asked you to review {what}
			</Trans>
		);
	}
	if (item.kind === "review_approved") {
		const approvals = item.data?.approvals;
		const required = item.data?.required;
		if (typeof approvals === "number" && typeof required === "number") {
			return (
				<Trans>
					{who} approved {what} ({approvals} of {required} approvals)
				</Trans>
			);
		}
		return (
			<Trans>
				{who} approved {what}
			</Trans>
		);
	}
	if (item.kind === "review_changes_requested") {
		return (
			<Trans>
				{who} asked for changes to {what}
			</Trans>
		);
	}
	return (
		<Trans>
			{who} on {what}
		</Trans>
	);
}

function NotificationRow({
	item,
	onOpen,
}: {
	item: NotificationItem;
	onOpen: (item: NotificationItem) => void;
}) {
	const { t, i18n } = useLingui();
	const text = useNotificationText(item);
	const unread = item.readAt === null;
	const body = (
		<>
			<UserAvatar user={item.actor ?? { id: "system" }} size={28} />
			<span className="grid min-w-0 flex-1 gap-0.5 text-start">
				<span dir="auto" className="text-sm leading-5 wrap-anywhere">
					{text}
				</span>
				{item.excerpt && (
					<span
						dir="auto"
						className="line-clamp-2 text-sm leading-5 text-kumo-subtle wrap-anywhere"
					>
						{item.excerpt}
					</span>
				)}
				<span className="text-xs text-kumo-subtle">
					<bdi>{formatRelativeTime(item.createdAt, i18n.locale)}</bdi>
				</span>
			</span>
			<span className="flex w-2 shrink-0 justify-center pt-2">
				{unread && (
					<span className="size-2 rounded-full bg-kumo-brand">
						<span className="sr-only">{t`Unread`}</span>
					</span>
				)}
			</span>
		</>
	);
	const rowClass = cn(
		"flex w-full items-start gap-3 rounded-md px-3 py-2.5 hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-brand",
		unread && "bg-kumo-tint/50",
	);
	if (item.collection && item.entryId) {
		return (
			<Link
				to="/content/$collection/$id"
				params={{ collection: item.collection, id: item.entryId }}
				search={item.threadId ? { thread: item.threadId } : {}}
				onClick={() => onOpen(item)}
				className={rowClass}
			>
				{body}
			</Link>
		);
	}
	return (
		<button type="button" onClick={() => onOpen(item)} className={cn(rowClass, "cursor-pointer")}>
			{body}
		</button>
	);
}

/**
 * The header's notifications bell: how many notifications on this site are
 * unread, and the list of them, each opening the thread it is about.
 */
export function NotificationsBell() {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const [open, setOpen] = React.useState(false);

	const unread = useQuery({
		queryKey: unreadNotificationsQueryKey,
		queryFn: fetchUnreadNotificationCount,
		refetchInterval: POLL_INTERVAL_MS,
		refetchOnWindowFocus: true,
		retry: false,
	});
	const list = useInfiniteQuery({
		queryKey: [...notificationsQueryKey, "list"],
		queryFn: ({ pageParam }) => fetchNotifications({ cursor: pageParam, limit: PAGE_SIZE }),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor,
		enabled: open,
		refetchOnWindowFocus: false,
	});
	// Shares the sidebar's query: the link shows only on sites that review before publishing.
	const reviewQueue = useQuery({
		queryKey: REVIEW_QUEUE_QUERY_KEY,
		queryFn: fetchReviewQueue,
		staleTime: 60 * 1000,
		retry: false,
		enabled: open,
	});
	const reviewsWaiting =
		reviewQueue.data && reviewQueue.data.required > 0 ? reviewQueue.data.items.length : null;

	const markRead = useMutation({
		mutationFn: markNotificationsRead,
		onSuccess: (result) => {
			queryClient.setQueryData(unreadNotificationsQueryKey, result.unreadCount);
			void queryClient.invalidateQueries({ queryKey: [...notificationsQueryKey, "list"] });
		},
	});

	// A newer unread count than the list's means something arrived: reload the list.
	const latestUnread = list.data?.pages[0]?.unreadCount;
	const count = unread.data ?? latestUnread ?? 0;
	React.useEffect(() => {
		if (
			open &&
			latestUnread !== undefined &&
			unread.data !== undefined &&
			unread.data !== latestUnread
		) {
			void list.refetch();
		}
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- refetch only when the counts disagree
	}, [open, unread.data]);

	const items = list.data?.pages.flatMap((page) => page.items) ?? [];
	const badge = count > MAX_BADGE ? `${MAX_BADGE}+` : String(count);
	const label =
		count > 0
			? plural(count, { one: "Notifications, # unread", other: "Notifications, # unread" })
			: t`Notifications`;

	const openItem = (item: NotificationItem) => {
		setOpen(false);
		if (item.readAt !== null) return;
		markRead.mutate(item.threadId ? { threadId: item.threadId } : { ids: [item.id] });
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Popover.Trigger asChild>
				<Button variant="ghost" size="sm" shape="square" aria-label={label} className="relative">
					<Bell className="size-4" aria-hidden="true" />
					{count > 0 && (
						<span
							aria-hidden="true"
							className="absolute -top-0.5 -end-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-kumo-danger px-1 text-[10px] font-semibold leading-none text-white tabular-nums"
						>
							{badge}
						</span>
					)}
				</Button>
			</Popover.Trigger>
			<Popover.Content align="end" className="w-[22rem] max-w-[calc(100vw-1rem)] p-0">
				<div className="flex items-center justify-between gap-2 border-b px-3 py-2">
					<Popover.Title className="text-sm font-semibold">{t`Notifications`}</Popover.Title>
					<Button
						variant="ghost"
						size="sm"
						disabled={count === 0 || markRead.isPending}
						onClick={() => markRead.mutate({ all: true })}
					>
						<Checks className="size-4 sm:me-1" aria-hidden="true" />
						<span>{t`Mark all as read`}</span>
					</Button>
				</div>
				<div className="max-h-[min(28rem,calc(100dvh-8rem))] overflow-y-auto p-1">
					{list.isPending ? (
						<p className="px-3 py-6 text-center text-sm text-kumo-subtle">{t`Loading…`}</p>
					) : list.isError ? (
						<div className="grid justify-items-center gap-2 px-3 py-6 text-center text-sm">
							<p className="text-kumo-danger">{t`Notifications couldn't be loaded.`}</p>
							<Button variant="secondary" size="sm" onClick={() => void list.refetch()}>
								{t`Try again`}
							</Button>
						</div>
					) : items.length === 0 ? (
						<div className="grid justify-items-center gap-1 px-3 py-8 text-center">
							<Bell className="size-6 text-kumo-subtle" aria-hidden="true" />
							<p className="text-sm font-medium">{t`You're all caught up`}</p>
							<p className="text-sm text-kumo-subtle">
								{t`Mentions, replies to your comment threads and reviews appear here.`}
							</p>
						</div>
					) : (
						<ul className="grid gap-0.5">
							{items.map((item) => (
								<li key={item.id}>
									<NotificationRow item={item} onOpen={openItem} />
								</li>
							))}
						</ul>
					)}
					{list.hasNextPage && (
						<div className="flex justify-center p-2">
							<Button
								variant="ghost"
								size="sm"
								disabled={list.isFetchingNextPage}
								onClick={() => void list.fetchNextPage()}
							>
								{t`Show more`}
							</Button>
						</div>
					)}
				</div>
				{reviewsWaiting !== null && (
					<div className="border-t p-1">
						<Link
							to="/reviews"
							onClick={() => setOpen(false)}
							className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-sm font-medium hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-brand"
						>
							<span>
								{reviewsWaiting > 0 ? t`Needs my review (${reviewsWaiting})` : t`Needs my review`}
							</span>
							<ArrowRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
						</Link>
					</div>
				)}
			</Popover.Content>
		</Popover>
	);
}
