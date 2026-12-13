import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../../dist/styles.css";
import { render } from "../../utils/render.tsx";

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, params, search, ...props }: any) => {
			const path = String(to)
				.replace("$collection", params?.collection ?? "")
				.replace("$id", params?.id ?? "");
			const query = search?.thread ? `?thread=${search.thread}` : "";
			return (
				<a
					href={path + query}
					{...props}
					onClick={(event) => {
						event.preventDefault();
						props.onClick?.(event);
					}}
				>
					{children}
				</a>
			);
		},
	};
});

const state = vi.hoisted(() => ({
	unread: 2,
	requests: [] as { url: string; body?: unknown }[],
	items: null as unknown[] | null,
	reviewsRequired: 0,
}));

const ITEMS = [
	{
		id: "n-2",
		kind: "mention",
		actor: { id: "user-ada", name: "Ada Lovelace", avatarUrl: null },
		collection: "posts",
		entryId: "entry-1",
		threadId: "thread-1",
		commentId: "c-2",
		subject: "Spring offers",
		excerpt: "@Grace Hopper can you check the prices?",
		data: null,
		createdAt: new Date().toISOString(),
		readAt: null,
	},
	{
		id: "n-1",
		kind: "reply",
		actor: { id: "user-lin", name: "Lin Chen", avatarUrl: null },
		collection: "pages",
		entryId: "entry-2",
		threadId: "thread-2",
		commentId: "c-1",
		subject: "About us",
		excerpt: "Fixed the heading.",
		data: null,
		createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
		readAt: null,
	},
];

vi.mock("../../../src/lib/api/client", async () => {
	const actual = await vi.importActual("../../../src/lib/api/client");
	const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
	return {
		...actual,
		apiFetch: vi.fn().mockImplementation((url: string, init?: RequestInit) => {
			state.requests.push({
				url,
				body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
			});
			if (url.includes("/notifications/unread"))
				return Promise.resolve(json({ count: state.unread }));
			if (url.includes("/notifications/read")) {
				state.unread = 0;
				return Promise.resolve(json({ updated: 2, unreadCount: 0 }));
			}
			if (url.endsWith("/reviews")) {
				return Promise.resolve(
					json({
						items: state.reviewsRequired > 0 ? [{ collection: "posts", entryId: "entry-9" }] : [],
						required: state.reviewsRequired,
					}),
				);
			}
			if (url.includes("/notifications?")) {
				return Promise.resolve(
					json({
						items: (state.items ?? ITEMS).map((item) =>
							state.unread === 0 ? { ...item, readAt: "x" } : item,
						),
						unreadCount: state.unread,
					}),
				);
			}
			return Promise.resolve(json({}));
		}),
	};
});

const { NotificationsBell } =
	await import("../../../src/components/notifications/NotificationsBell");

function Wrapper({ children }: { children: React.ReactNode }) {
	const [client] = React.useState(
		() => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
	);
	return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("NotificationsBell", () => {
	beforeEach(() => {
		state.unread = 2;
		state.requests = [];
		state.items = null;
		state.reviewsRequired = 0;
	});

	it("shows the unread count and lists notifications with links that open the thread", async () => {
		const screen = await render(
			<Wrapper>
				<NotificationsBell />
			</Wrapper>,
		);
		const bell = screen.getByRole("button", { name: "Notifications, 2 unread" });
		await expect.element(bell).toBeInTheDocument();

		await bell.click();
		const mention = page.getByRole("link", { name: /Ada Lovelace mentioned you on Spring offers/ });
		await expect.element(mention).toHaveAttribute("href", "/content/posts/entry-1?thread=thread-1");
		await expect
			.element(page.getByRole("link", { name: /Lin Chen replied on About us/ }))
			.toBeInTheDocument();

		await mention.click();
		await vi.waitFor(() =>
			expect(
				state.requests.find((request) => request.url.includes("/notifications/read"))?.body,
			).toEqual({
				threadId: "thread-1",
			}),
		);
		await expect.element(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
	});

	it("shows review notifications, linking to the entry and the send-back thread", async () => {
		state.unread = 3;
		state.reviewsRequired = 2;
		const base = {
			collection: "posts",
			entryId: "entry-9",
			commentId: null,
			subject: "Quarterly results",
			createdAt: new Date().toISOString(),
			readAt: null,
		};
		state.items = [
			{
				...base,
				id: "r-3",
				kind: "review_changes_requested",
				actor: { id: "user-ada", name: "Ada Lovelace", avatarUrl: null },
				threadId: "thread-9",
				excerpt: "Please check the revenue figures.",
				data: {},
			},
			{
				...base,
				id: "r-2",
				kind: "review_approved",
				actor: { id: "user-lin", name: "Lin Chen", avatarUrl: null },
				threadId: null,
				excerpt: null,
				data: { approvals: 1, required: 2 },
			},
			{
				...base,
				id: "r-1",
				kind: "review_requested",
				actor: { id: "user-wren", name: "Wren", avatarUrl: null },
				threadId: null,
				excerpt: null,
				data: {},
			},
		];
		const screen = await render(
			<Wrapper>
				<NotificationsBell />
			</Wrapper>,
		);
		await screen.getByRole("button", { name: "Notifications, 3 unread" }).click();

		const changes = page.getByRole("link", {
			name: /Ada Lovelace asked for changes to Quarterly results/,
		});
		await expect.element(changes).toHaveAttribute("href", "/content/posts/entry-9?thread=thread-9");
		await expect.element(changes).toHaveTextContent(/Please check the revenue figures\./);
		await expect
			.element(
				page.getByRole("link", {
					name: /Lin Chen approved Quarterly results \(1 of 2 approvals\)/,
				}),
			)
			.toHaveAttribute("href", "/content/posts/entry-9");
		const requested = page.getByRole("link", {
			name: /Wren asked you to review Quarterly results/,
		});
		await expect.element(requested).toHaveAttribute("href", "/content/posts/entry-9");
		await expect
			.element(page.getByRole("link", { name: "Needs my review (1)" }))
			.toHaveAttribute("href", "/reviews");

		await requested.click();
		await vi.waitFor(() =>
			expect(
				state.requests.find((request) => request.url.includes("/notifications/read"))?.body,
			).toEqual({ ids: ["r-1"] }),
		);
	});

	it("leaves out the review link on a site that doesn't review", async () => {
		const screen = await render(
			<Wrapper>
				<NotificationsBell />
			</Wrapper>,
		);
		await screen.getByRole("button", { name: "Notifications, 2 unread" }).click();
		await expect
			.element(page.getByRole("link", { name: /Ada Lovelace mentioned you/ }))
			.toBeInTheDocument();
		await vi.waitFor(() =>
			expect(state.requests.some((request) => request.url.endsWith("/reviews"))).toBe(true),
		);
		await expect
			.element(page.getByRole("link", { name: /Needs my review/ }))
			.not.toBeInTheDocument();
	});

	it("marks every notification read", async () => {
		const screen = await render(
			<Wrapper>
				<NotificationsBell />
			</Wrapper>,
		);
		await screen.getByRole("button", { name: "Notifications, 2 unread" }).click();
		await page.getByRole("button", { name: "Mark all as read" }).click();
		await vi.waitFor(() =>
			expect(
				state.requests.find((request) => request.url.includes("/notifications/read"))?.body,
			).toEqual({
				all: true,
			}),
		);
		await expect.element(page.getByRole("button", { name: "Mark all as read" })).toBeDisabled();
	});

	it("says when there is nothing to read", async () => {
		state.unread = 0;
		const { apiFetch } = await import("../../../src/lib/api/client");
		vi.mocked(apiFetch).mockImplementationOnce(() =>
			Promise.resolve(new Response(JSON.stringify({ data: { count: 0 } }), { status: 200 })),
		);
		vi.mocked(apiFetch).mockImplementationOnce(() =>
			Promise.resolve(
				new Response(JSON.stringify({ data: { items: [], unreadCount: 0 } }), { status: 200 }),
			),
		);
		const screen = await render(
			<Wrapper>
				<NotificationsBell />
			</Wrapper>,
		);
		await screen.getByRole("button", { name: "Notifications" }).click();
		await expect.element(page.getByText("You're all caught up")).toBeInTheDocument();
	});
});
