import { Toasty } from "@cloudflare/kumo";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { SessionList } from "../../../src/components/settings/SessionList";
import type { UserSession } from "../../../src/lib/api";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchSessions: vi.fn(),
	revokeSession: vi.fn(),
	revokeOtherSessions: vi.fn(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

export const SESSIONS: UserSession[] = [
	{
		id: "s-current",
		method: "passkey",
		secondFactor: true,
		ip: "203.0.113.24",
		userAgent:
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
		createdAt: hoursAgo(5),
		lastSeenAt: hoursAgo(0),
		expiresAt: hoursAgo(-700),
		current: true,
	},
	{
		id: "s-phone",
		method: "oauth",
		secondFactor: false,
		ip: "198.51.100.7",
		userAgent:
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1",
		createdAt: hoursAgo(50),
		lastSeenAt: hoursAgo(20),
		expiresAt: hoursAgo(-600),
		current: false,
	},
];

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchSessions.mockResolvedValue(SESSIONS);
	api.revokeSession.mockResolvedValue(undefined);
	api.revokeOtherSessions.mockResolvedValue({ revoked: 1 });
});

describe("SessionList", () => {
	it("shows where each session signed in from and marks this one", async () => {
		const screen = await render(
			<Toasty>
				<SessionList />
			</Toasty>,
		);
		await expect.element(screen.getByText("Chrome on macOS")).toBeInTheDocument();
		await expect.element(screen.getByText("Safari on iOS")).toBeInTheDocument();
		await expect.element(screen.getByText("This session")).toBeInTheDocument();
		await expect.element(screen.getByText("198.51.100.7")).toBeInTheDocument();
	});

	it("signs out another session, or all of them", async () => {
		const screen = await render(
			<Toasty>
				<SessionList />
			</Toasty>,
		);
		await screen.getByRole("button", { name: "Sign out", exact: true }).click();
		await vi.waitFor(() => expect(api.revokeSession).toHaveBeenCalledWith("s-phone"));
		await screen.getByRole("button", { name: "Sign out all other sessions" }).click();
		await vi.waitFor(() => expect(api.revokeOtherSessions).toHaveBeenCalled());
	});

	it("shows the current session and four others, with the rest behind Show more", async () => {
		const many = Array.from({ length: 16 }, (_, index) => ({
			...SESSIONS[1]!,
			id: `s-${index}`,
			createdAt: hoursAgo(index + 1),
		}));
		api.fetchSessions.mockResolvedValue([...many.slice(0, 3), SESSIONS[0], ...many.slice(3)]);
		const screen = await render(
			<Toasty>
				<SessionList />
			</Toasty>,
		);
		await expect.element(screen.getByText("This session")).toBeVisible();
		expect(screen.getByRole("button", { name: "Sign out", exact: true }).elements()).toHaveLength(
			4,
		);
		await screen.getByRole("button", { name: "Show 12 more sessions" }).click();
		expect(screen.getByRole("button", { name: "Sign out", exact: true }).elements()).toHaveLength(
			16,
		);
	});
});
