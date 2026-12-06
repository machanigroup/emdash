import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import type { DashboardStats } from "../../../src/lib/api/dashboard";
import type { DashboardOverview } from "../../../src/lib/api/dashboard-overview.js";
import type { SiteHealth } from "../../../src/lib/api/multisite-ops.js";
import { render } from "../../utils/render.tsx";
import {
	emptyOverview,
	emptyStats,
	filledOverview,
	LONG_FORM,
	LONG_TITLE,
	manifest,
	ORGS,
	SITE_HEALTH,
} from "./fixtures.js";

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, params, search: _search, ...props }: any) => {
			let href = String(to ?? "");
			for (const [key, value] of Object.entries((params ?? {}) as Record<string, string>)) {
				href = href.replace(key === "_splat" ? "$" : `$${key}`, value);
			}
			return (
				<a href={href} {...props}>
					{children}
				</a>
			);
		},
	};
});

const mocks = vi.hoisted(() => ({
	user: vi.fn(),
	stats: vi.fn<() => Promise<DashboardStats>>(),
	overview: vi.fn<(since?: string | null) => Promise<DashboardOverview>>(),
	reviews: vi.fn<() => Promise<{ count: number } | null>>(),
	unread: vi.fn<() => Promise<{ count: number } | null>>(),
	store: vi.fn<() => Promise<{ updates: number } | null>>(),
	orgs: vi.fn(),
	health: vi.fn<() => Promise<{ items: SiteHealth[]; checkedAt: string }>>(),
	multiSite: { current: true },
}));

vi.mock("../../../src/lib/api/current-user", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../../src/lib/api/current-user")>()),
	useCurrentUser: () => mocks.user(),
}));

vi.mock("../../../src/lib/api/dashboard", async () => ({
	...(await vi.importActual("../../../src/lib/api/dashboard")),
	fetchDashboardStats: () => mocks.stats(),
}));

vi.mock("../../../src/lib/api/dashboard-overview.js", async () => ({
	...(await vi.importActual("../../../src/lib/api/dashboard-overview.js")),
	fetchDashboardOverview: (since?: string | null) => mocks.overview(since),
	fetchReviewSummary: () => mocks.reviews(),
	fetchUnreadSummary: () => mocks.unread(),
	fetchPluginStoreSummary: () => mocks.store(),
}));

vi.mock("../../../src/lib/api/multisite-ops.js", async () => ({
	...(await vi.importActual("../../../src/lib/api/multisite-ops.js")),
	fetchSiteHealth: () => mocks.health(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual("../../../src/lib/api")),
	fetchOrganizations: () => mocks.orgs(),
	fetchManifest: async () =>
		mocks.multiSite.current
			? { ...manifest, multiSite: { siteId: "mg-main", orgId: "mg" } }
			: manifest,
	fetchSwitcherSites: async () => [
		{
			id: "mg-main",
			name: "Machani Group website",
			orgId: "mg",
			orgName: "Machani Group",
			role: 50,
			url: null,
		},
	],
}));

vi.mock("../../../src/lib/api/calendar.js", async () => ({
	...(await vi.importActual("../../../src/lib/api/calendar.js")),
	fetchCalendarPage: async () => ({ items: [] }),
}));

const { Dashboard } = await import("../../../src/components/Dashboard");

const ROLES = { subscriber: 10, contributor: 20, author: 30, editor: 40, admin: 50 } as const;

function asRole(role: number, name = "Asha Rao") {
	mocks.user.mockReturnValue({ data: { id: "me", name, email: "asha@example.com", role } });
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.multiSite.current = true;
	window.localStorage.clear();
	asRole(ROLES.admin);
	mocks.stats.mockResolvedValue(emptyStats());
	mocks.overview.mockResolvedValue(emptyOverview());
	mocks.reviews.mockResolvedValue(null);
	mocks.unread.mockResolvedValue(null);
	mocks.store.mockResolvedValue(null);
	mocks.orgs.mockResolvedValue({ items: ORGS, canCreate: true, canMonitor: false });
	mocks.health.mockResolvedValue({ items: SITE_HEALTH, checkedAt: new Date().toISOString() });
});

afterEach(() => {
	vi.useRealTimers();
});

describe("Dashboard greeting", () => {
	it.each([
		["2026-12-04T09:00:00", "Good morning, Asha"],
		["2026-12-04T12:00:00", "Good afternoon, Asha"],
		["2026-12-04T16:59:00", "Good afternoon, Asha"],
		["2026-12-04T17:00:00", "Good evening, Asha"],
	])("at %s local time says %s", async (time, greeting) => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date(time));

		const screen = await render(<Dashboard manifest={manifest} />);

		await expect.element(screen.getByTestId("dashboard-greeting-text")).toHaveTextContent(greeting);
	});

	it("greets people without a name, and names the site and today's date", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-04T19:30:00"));
		asRole(ROLES.admin, "");
		// A single-site deployment: the greeting names the site from its title.
		mocks.multiSite.current = false;

		const screen = await render(<Dashboard manifest={manifest} />);

		await expect
			.element(screen.getByTestId("dashboard-greeting-text"))
			.toHaveTextContent(/^Good evening$/);
		const greeting = screen.getByTestId("dashboard-greeting");
		await expect.element(greeting).toHaveTextContent("Xarpie Labs");
		await expect.element(greeting).toHaveTextContent("Friday, December 4, 2026");
	});

	it("counts what needs attention with a plural", async () => {
		mocks.reviews.mockResolvedValue({ count: 2 });
		mocks.unread.mockResolvedValue({ count: 1 });

		const screen = await render(<Dashboard manifest={manifest} />);

		await expect
			.element(screen.getByTestId("dashboard-attention-summary"))
			.toHaveTextContent("3 things need your attention.");
	});

	it("says one thing in the singular, and nothing when all is clear", async () => {
		mocks.unread.mockResolvedValue({ count: 1 });
		const screen = await render(<Dashboard manifest={manifest} />);
		await expect
			.element(screen.getByTestId("dashboard-attention-summary"))
			.toHaveTextContent("One thing needs your attention.");

		mocks.unread.mockResolvedValue({ count: 0 });
		const clear = await render(<Dashboard manifest={manifest} />);
		await expect
			.element(clear.getByTestId("dashboard-attention-summary").last())
			.toHaveTextContent("Nothing needs your attention right now.");
	});
});

describe("Dashboard widgets", () => {
	it("shows every widget's empty state with what to do next", async () => {
		const screen = await render(<Dashboard manifest={manifest} />);

		const attention = screen.getByTestId("dashboard-needs-attention");
		await expect.element(attention.getByText("All clear")).toBeVisible();
		const publishing = screen.getByTestId("dashboard-publishing");
		await expect.element(publishing.getByText("Nothing published yet")).toBeVisible();
		await expect.element(publishing.getByText("No drafts in progress")).toBeVisible();
		await expect
			.element(screen.getByTestId("dashboard-leads").getByText("No forms yet"))
			.toBeVisible();
		await expect
			.element(screen.getByTestId("dashboard-team-activity").getByText("No activity yet"))
			.toBeVisible();
		const health = screen.getByTestId("dashboard-site-health");
		await expect.element(health.getByText("All checks pass")).toBeVisible();
		await expect.element(health.getByText("No backups")).toBeVisible();
	});

	it("shows new leads per form, and no new ones since the last visit", async () => {
		const overview = filledOverview();
		mocks.overview.mockResolvedValue(overview);
		const screen = await render(<Dashboard manifest={manifest} />);
		const leads = screen.getByTestId("dashboard-leads");
		await expect.element(leads.getByText(LONG_FORM)).toBeVisible();
		await expect.element(leads).toHaveTextContent("new submissions since your last visit");

		mocks.overview.mockResolvedValue({
			...overview,
			leads: { ...overview.leads!, total: 0, forms: [] },
		});
		const quiet = await render(<Dashboard manifest={manifest} />);
		await expect
			.element(quiet.getByTestId("dashboard-leads").last().getByText("No new submissions"))
			.toBeVisible();
	});

	it("fills every widget from the overview", async () => {
		mocks.overview.mockResolvedValue(filledOverview());
		mocks.reviews.mockResolvedValue({ count: 2 });
		mocks.unread.mockResolvedValue({ count: 4 });

		const screen = await render(<Dashboard manifest={manifest} />);

		const attention = screen.getByTestId("dashboard-needs-attention");
		await expect
			.element(attention.getByRole("link", { name: /Waiting for my review/ }))
			.toHaveAttribute("href", "/reviews");
		await expect.element(screen.getByTestId("attention-unread")).toHaveTextContent("4");
		await expect.element(screen.getByTestId("attention-health")).toHaveTextContent("2");

		const publishing = screen.getByTestId("dashboard-publishing");
		await expect
			.element(publishing.getByRole("link", { name: new RegExp(LONG_TITLE.slice(0, 30)) }))
			.toHaveAttribute("href", "/content/posts/p1");
		await expect.element(publishing.getByText("Drafts in progress (7)")).toBeVisible();
		await expect.element(publishing.getByText("Yours")).toBeVisible();

		const health = screen.getByTestId("dashboard-site-health");
		await expect.element(health.getByText("2 checks failing")).toBeVisible();
		await expect.element(health.getByText("Failed (HTTP 502)")).toBeVisible();

		const activity = screen.getByTestId("dashboard-team-activity");
		await expect.element(activity.getByTitle(`Asha Rao published ${LONG_TITLE}`)).toBeVisible();
		await expect.element(activity.getByTitle("Ravi Kumar uploaded hero.jpg")).toBeVisible();
		await expect.element(activity.getByText(LONG_TITLE)).toBeVisible();
	});

	it("asks for new leads since the user's last visit to this site", async () => {
		window.localStorage.setItem("emdash:dashboard:last-visit:site:me", "2026-12-01T08:00:00.000Z");

		await render(<Dashboard manifest={manifest} />);

		await expect.poll(() => mocks.overview.mock.calls[0]?.[0]).toBe("2026-12-01T08:00:00.000Z");
		const stored = window.localStorage.getItem("emdash:dashboard:last-visit:site:me");
		expect(stored && stored > "2026-12-01T08:00:00.000Z").toBe(true);
	});

	it("hides review and notification rows when the server doesn't have those features", async () => {
		const screen = await render(<Dashboard manifest={manifest} />);

		await expect.element(screen.getByTestId("attention-health")).toBeVisible();
		await expect.element(screen.getByTestId("attention-reviews")).not.toBeInTheDocument();
		await expect.element(screen.getByTestId("attention-unread")).not.toBeInTheDocument();
	});

	it("leaves out New leads when the Forms plugin is off", async () => {
		const screen = await render(
			<Dashboard manifest={{ ...manifest, plugins: { "emdash-forms": { enabled: false } } }} />,
		);

		await expect.element(screen.getByTestId("dashboard-publishing")).toBeVisible();
		await expect.element(screen.getByTestId("dashboard-leads")).not.toBeInTheDocument();
	});
});

describe("Dashboard widgets by role", () => {
	it.each([
		["contributor", ROLES.contributor, ["needs-attention", "publishing"]],
		["author", ROLES.author, ["needs-attention", "publishing"]],
		["editor", ROLES.editor, ["needs-attention", "publishing", "leads", "team-activity"]],
		[
			"admin",
			ROLES.admin,
			["needs-attention", "publishing", "site-health", "leads", "team-activity"],
		],
	] as const)("shows a %s only their widgets", async (_name, role, visible) => {
		asRole(role);
		const screen = await render(<Dashboard manifest={manifest} />);
		await expect.element(screen.getByTestId("dashboard-publishing")).toBeVisible();

		const shown = Array.from(
			screen.container.querySelectorAll("[data-testid^='dashboard-']"),
			(element) => element.getAttribute("data-testid")!.replace("dashboard-", ""),
		).filter((id) =>
			["needs-attention", "publishing", "site-health", "leads", "team-activity"].includes(id),
		);
		expect(shown.toSorted()).toEqual([...visible].toSorted());
	});

	it("shows subscribers no operations and doesn't ask for them", async () => {
		asRole(ROLES.subscriber);
		const screen = await render(<Dashboard manifest={manifest} />);

		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Dashboard" }))
			.toBeInTheDocument();
		await expect.element(screen.getByTestId("dashboard-greeting-text")).toBeVisible();
		await expect.element(screen.getByTestId("dashboard-ops")).not.toBeInTheDocument();
		expect(mocks.overview).not.toHaveBeenCalled();
		expect(mocks.reviews).not.toHaveBeenCalled();
	});
});

describe("Dashboard All companies view", () => {
	const multiSiteManifest = { ...manifest, multiSite: { siteId: "mg-main", orgId: "mg" } };

	it("is offered to Deployment Admins and shows one card per company", async () => {
		mocks.orgs.mockResolvedValue({ items: ORGS, canCreate: true, canMonitor: true });
		mocks.store.mockResolvedValue({ updates: 3 });

		const screen = await render(<Dashboard manifest={multiSiteManifest} />);
		await expect
			.element(screen.getByTestId("dashboard-greeting"))
			.toHaveTextContent("Machani Group website");
		expect(mocks.health).not.toHaveBeenCalled();

		await userEvent.click(screen.getByRole("tab", { name: "All companies" }));

		const cards = screen.getByTestId("company-card");
		await expect.element(cards.first()).toBeVisible();
		expect(cards.elements()).toHaveLength(3);
		const machani = cards.nth(0);
		await expect
			.element(machani.getByRole("link", { name: "Machani Group" }))
			.toHaveAttribute("href", "/organizations/mg");
		await expect.element(machani.getByText("1 site needs attention")).toBeVisible();
		await expect.element(machani.getByRole("definition").nth(2)).toHaveTextContent("3");
		await expect.element(cards.nth(1).getByText("1 site without one")).toBeVisible();
		await expect.element(cards.nth(2).getByText("No sites yet")).toBeVisible();
		await expect
			.element(screen.getByTestId("dashboard-all-companies"))
			.toHaveTextContent("2 sites across the group need attention.");
		await expect
			.element(screen.getByRole("link", { name: "3 plugin updates available" }))
			.toBeVisible();
		await expect.element(screen.getByTestId("dashboard-ops")).not.toBeInTheDocument();
	});

	it("is not offered to admins who can't monitor the deployment", async () => {
		const screen = await render(<Dashboard manifest={multiSiteManifest} />);

		await expect.element(screen.getByTestId("dashboard-ops")).toBeVisible();
		await expect.poll(() => mocks.orgs.mock.calls.length).toBeGreaterThan(0);
		await expect
			.element(screen.getByRole("tab", { name: "All companies" }))
			.not.toBeInTheDocument();
	});

	it("is not asked for outside multi-site mode or below Admin", async () => {
		await render(<Dashboard manifest={manifest} />);
		asRole(ROLES.editor);
		await render(<Dashboard manifest={multiSiteManifest} />);

		expect(mocks.orgs).not.toHaveBeenCalled();
	});
});
