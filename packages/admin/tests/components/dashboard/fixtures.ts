import type { AdminManifest } from "../../../src/lib/api";
import type { DashboardStats } from "../../../src/lib/api/dashboard";
import type { DashboardOverview } from "../../../src/lib/api/dashboard-overview.js";
import type { SiteHealth } from "../../../src/lib/api/multisite-ops.js";

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

export const LONG_TITLE =
	"How We Migrated 1,284 WordPress Sites to EmDash Without Losing a Single Comment, Redirect, or Custom Field";
export const LONG_FORM =
	"Enquiry about residential and commercial property investment opportunities across all regions";

export const manifest: AdminManifest = {
	version: "1.0.0",
	hash: "test",
	authMode: "passkey",
	siteTitle: "Xarpie Labs",
	collections: {
		posts: {
			label: "Posts",
			labelSingular: "Post",
			supports: [],
			hasSeo: false,
			fields: {},
		},
	},
	plugins: { "emdash-forms": { enabled: true } },
};

export function emptyStats(): DashboardStats {
	return {
		collections: [
			{ slug: "posts", label: "Posts", total: 0, published: 0, draft: 0, scheduled: 0 },
		],
		mediaCount: 0,
		userCount: 1,
		recentItems: [],
		schedulerHealth: { status: "healthy", lastCompletedAt: hoursAgo(0) },
		policyRejectedScheduled: 0,
		policyRejections: [],
	};
}

export function emptyOverview(): DashboardOverview {
	return {
		publishing: { recentlyPublished: [], drafts: [], draftCount: 0, myDraftCount: 0 },
		leads: { since: hoursAgo(24), total: 0, forms: [], formCount: 0 },
		health: {
			lastPublish: null,
			lastWebhook: null,
			backup: { lastAt: null, scheduled: false, storage: true },
			scheduled: {
				upcoming: 0,
				overdue: 0,
				rejected: 0,
				scheduler: { status: "unknown", lastCompletedAt: null },
			},
		},
		activity: { source: "revisions", items: [] },
	};
}

export function filledOverview(): DashboardOverview {
	const entry = (id: string, title: string, at: string, mine = false) => ({
		id,
		collection: "posts",
		collectionLabel: "Customer Success Stories, Case Studies & Partner Spotlights",
		title,
		locale: null,
		at,
		authorId: mine ? "me" : "someone",
		mine,
	});
	return {
		publishing: {
			recentlyPublished: [
				entry("p1", LONG_TITLE, hoursAgo(2)),
				entry("p2", "Launch notes", hoursAgo(30)),
			],
			drafts: [
				entry("d1", "My draft about the roadmap", hoursAgo(1), true),
				entry("d2", "Their draft", hoursAgo(5)),
			],
			draftCount: 7,
			myDraftCount: 1,
		},
		leads: {
			since: hoursAgo(24),
			total: 5,
			forms: [
				{ id: "f1", name: LONG_FORM, count: 4 },
				{ id: "f2", name: "Contact", count: 1 },
			],
			formCount: 3,
		},
		health: {
			lastPublish: { at: hoursAgo(2), collection: "posts", id: "p1" },
			lastWebhook: { at: hoursAgo(2), event: "content:publish", status: "failed", httpStatus: 502 },
			backup: { lastAt: hoursAgo(80), scheduled: true, storage: true },
			scheduled: {
				upcoming: 3,
				overdue: 0,
				rejected: 0,
				scheduler: { status: "healthy", lastCompletedAt: hoursAgo(0) },
			},
		},
		activity: {
			source: "audit",
			items: [
				{
					key: "a1",
					at: hoursAgo(1),
					action: "publish",
					collection: "posts",
					resourceId: "p1",
					resourceType: "content",
					title: LONG_TITLE,
					userId: "asha",
					userName: "Asha Rao",
				},
				{
					key: "a2",
					at: hoursAgo(3),
					action: "media:upload",
					collection: null,
					resourceId: "m1",
					resourceType: "media",
					title: "hero.jpg",
					userId: "ravi",
					userName: "Ravi Kumar",
				},
			],
		},
	};
}

function site(
	overrides: Partial<SiteHealth> & Pick<SiteHealth, "siteId" | "orgId" | "orgName">,
): SiteHealth {
	return {
		siteName: overrides.siteId,
		status: "active",
		database: { reachable: true, latencyMs: 4 },
		lastPublish: { at: hoursAgo(3), collection: "posts", id: "p" },
		lastWebhook: { at: hoursAgo(3), event: "content:publish", status: "success", httpStatus: 200 },
		backup: { lastAt: hoursAgo(20), scheduled: true },
		media: { count: 10, unregisteredFiles: 0, scanComplete: true },
		scheduled: {
			upcoming: 2,
			overdue: 0,
			rejected: 0,
			scheduler: { status: "healthy", lastCompletedAt: hoursAgo(0) },
		},
		...overrides,
	};
}

export const ORGS = [
	{
		id: "mg",
		slug: "machani-group",
		name: "Machani Group",
		role: 50,
		siteCount: 2,
		memberCount: 4,
	},
	{ id: "tresa", slug: "tresa", name: "Tresa Motors", role: 50, siteCount: 1, memberCount: 2 },
	{
		id: "new",
		slug: "new",
		name: "A company with a very long name for the group dashboard",
		role: 50,
		siteCount: 0,
		memberCount: 1,
	},
];

export const SITE_HEALTH: SiteHealth[] = [
	site({ siteId: "mg-main", orgId: "mg", orgName: "Machani Group" }),
	site({
		siteId: "mg-careers",
		orgId: "mg",
		orgName: "Machani Group",
		lastWebhook: { at: hoursAgo(1), event: "content:publish", status: "failed", httpStatus: 500 },
		scheduled: {
			upcoming: 1,
			overdue: 2,
			rejected: 1,
			scheduler: { status: "stale", lastCompletedAt: hoursAgo(9) },
		},
	}),
	site({
		siteId: "tresa",
		orgId: "tresa",
		orgName: "Tresa Motors",
		backup: { lastAt: null, scheduled: false },
	}),
];
