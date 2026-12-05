import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
	handleAddMember,
	handleCreateOrg,
	handleCreateSite,
	handleGetOrg,
	handlePreviewInviteEmail,
	handleResendInvite,
	handleSendTestInviteEmail,
	INVITE_EMAIL_LIMITS,
	type MultiSiteActor,
	type MultiSiteHandlerContext,
} from "../../../src/api/handlers/multisite.js";
import { multiSiteRequest } from "../../../src/api/multisite-route.js";
import type { EmDashConfig } from "../../../src/astro/integration/runtime.js";
import type { SiteRouter } from "../../../src/astro/middleware/site.js";
import { AuditRepository } from "../../../src/database/repositories/audit.js";
import { runControlPlaneMigrations } from "../../../src/multisite/migrations.js";
import { inviteToOrg, listOrgInvites } from "../../../src/multisite/repository.js";
import type { ControlPlaneDatabase } from "../../../src/multisite/types.js";
import {
	clearDevEmails,
	devConsoleEmailDeliver,
	getDevEmails,
} from "../../../src/plugins/email-console.js";
import { EmailPipeline } from "../../../src/plugins/email.js";
import { HookPipeline } from "../../../src/plugins/hooks.js";
import type { ResolvedPlugin } from "../../../src/plugins/types.js";
import {
	type DialectTestContext,
	describeEachDialect,
	setupForDialect,
	teardownForDialect,
} from "../../utils/test-db.js";

const admin: MultiSiteActor = { id: "user-admin", role: Role.ADMIN };
const priya: MultiSiteActor = { id: "user-priya", role: Role.SUBSCRIBER };
const ravi: MultiSiteActor = { id: "user-ravi", role: Role.SUBSCRIBER };
const outsider: MultiSiteActor = { id: "user-out", role: Role.SUBSCRIBER };

const DAY = 24 * 60 * 60 * 1000;

function ok<T>(result: { success: boolean; data?: T; error?: unknown }): T {
	if (!result.success) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
	return result.data as T;
}

/** The email pipeline, with the dev console provider selected when `withProvider`. */
function emailPipeline(db: Kysely<never>, withProvider: boolean): EmailPipeline {
	const provider: ResolvedPlugin = {
		id: "console",
		version: "1.0.0",
		capabilities: ["hooks.email-transport:register"],
		allowedHosts: [],
		storage: {},
		admin: { pages: [], widgets: [] },
		hooks: {
			"email:deliver": {
				pluginId: "console",
				handler: devConsoleEmailDeliver,
				priority: 100,
				timeout: 5000,
				dependencies: [],
				errorPolicy: "continue",
				exclusive: true,
			},
		},
		routes: {},
	} as ResolvedPlugin;
	const hooks = new HookPipeline(withProvider ? [provider] : [], { db } as never);
	if (withProvider) hooks.setExclusiveSelection("email:deliver", "console");
	return new EmailPipeline(hooks);
}

describeEachDialect("invitation emails", (dialect) => {
	let db: DialectTestContext;
	let controlPlane: Kysely<ControlPlaneDatabase>;
	let orgId: string;
	let config: EmDashConfig;

	/** The handler context a route builds for `actor`, with or without an active email provider. */
	function routeContext(
		actor: MultiSiteActor,
		withProvider = true,
		sites: {
			siteById?: (siteId: string) => Promise<unknown>;
			runOnSite?: (site: never, fn: (runtime: never) => Promise<unknown>) => Promise<unknown>;
		} = {},
	): MultiSiteHandlerContext {
		const router = {
			controlPlane,
			controlAccounts: db.db,
			deployment: config,
			siteDatabase: async () => null,
			siteById: sites.siteById ?? (async () => null),
			invalidate: () => {},
		} as unknown as SiteRouter;
		const result = multiSiteRequest(
			{
				emdashMultiSite: { router, config, runOnSite: sites.runOnSite as never },
				emdash: {
					db: db.db,
					config,
					email: emailPipeline(db.db as Kysely<never>, withProvider),
				} as never,
				user: actor,
			},
			"multisite:people",
			new Request("https://admin.example.com/_emdash/api/multisite/orgs/x/members", {
				method: "POST",
			}),
		);
		if (result instanceof Response) throw new Error("expected a multi-site request");
		return result.ctx;
	}

	beforeEach(async () => {
		clearDevEmails();
		db = await setupForDialect(dialect);
		controlPlane = db.db.withTables<ControlPlaneDatabase>();
		await runControlPlaneMigrations(controlPlane);
		for (const [id, email, name] of [
			[admin.id, "admin@example.com", "Asha Admin"],
			[priya.id, "priya@example.com", "Priya"],
			[ravi.id, "ravi@example.com", "Ravi"],
			[outsider.id, "out@example.com", "Out"],
		] as const) {
			await db.db
				.insertInto("users")
				.values({ id, email, name, role: 10, email_verified: 1 })
				.execute();
		}
		const multiSite = {
			controlPlane: { url: "control" },
			databases: { "brand-a": { url: "a" }, "main-by-name": { url: "default" } },
			adminUrl: "https://admin.example.com",
		};
		config = {
			database: { entrypoint: "test", type: "sqlite", config: { url: "default" } },
			siteUrl: "https://admin.example.com",
			admin: { siteName: "Machani Group", logo: "/_brand/logo.png", accentColor: "#115b78" },
			authProviders: [{ id: "google", label: "Google" }],
			multiSite,
		} as EmDashConfig;
		const ctx = routeContext(admin);
		orgId = ok(await handleCreateOrg(ctx, admin, { slug: "acme", name: "Acme" })).id;
		ok(
			await handleCreateSite(ctx, admin, orgId, {
				slug: "tresa",
				name: "Tresa Motors",
				databaseRef: "brand-a",
				hostnames: ["tresa.example"],
			}),
		);
		ok(
			await handleAddMember(routeContext(admin, false), admin, orgId, {
				email: "priya@example.com",
				role: Role.ADMIN,
			}),
		);
		ok(
			await handleAddMember(routeContext(admin, false), admin, orgId, {
				email: "ravi@example.com",
				role: Role.EDITOR,
			}),
		);
	});

	afterEach(async () => {
		vi.useRealTimers();
		await teardownForDialect(db);
	});

	it("sends each person their own email through the pipeline when a provider is active", async () => {
		const ctx = routeContext(priya);
		expect(ok(await handleGetOrg(ctx, priya, orgId)).inviteEmail).toBe(true);

		const invited = ok(
			await handleAddMember(ctx, priya, orgId, { email: "new@example.com", role: Role.AUTHOR }),
		);
		const added = ok(
			await handleAddMember(ctx, priya, orgId, { email: "out@example.com", role: Role.AUTHOR }),
		);

		expect(invited).toEqual({ status: "invited", emailDelivery: "sent" });
		expect(added).toEqual({ status: "added", emailDelivery: "sent" });
		const emails = getDevEmails().toReversed();
		expect(emails.map((email) => [email.message.to, email.source])).toEqual([
			["new@example.com", "system"],
			["out@example.com", "system"],
		]);
		const [invitation, addition] = emails.map((email) => email.message);
		expect(invitation!.subject).toBe("Priya invited you to Acme");
		expect(invitation!.html).toContain("Accept invitation");
		expect(invitation!.html).toContain(
			"https://admin.example.com/_emdash/admin/invite/accept?token=",
		);
		expect(invitation!.html).toContain("Tresa Motors");
		expect(invitation!.text).toContain("Sign in with Google using new@example.com.");
		expect(invitation!.text).toContain("Author");
		expect(addition!.subject).toBe("You've been added to Acme");
		expect(addition!.html).not.toContain("token=");

		const audit = await new AuditRepository(db.db).findMany({ action: "org_invite_email_send" });
		expect(
			audit.items
				.map((entry) => entry.details?.email)
				.toSorted((a, b) => String(a).localeCompare(String(b))),
		).toEqual(["new@example.com", "out@example.com"]);
		expect(JSON.stringify(audit.items)).not.toContain("token");
	});

	it("sends through the email provider of the site on the main database when the admin host has none", async () => {
		const main = ok(
			await handleCreateSite(routeContext(admin), admin, orgId, {
				slug: "main",
				name: "Main",
				databaseRef: "main-by-name",
				hostnames: ["main.example"],
			}),
		);
		const sitePipeline = emailPipeline(db.db as Kysely<never>, true);
		const ranOn: string[] = [];
		const ctx = routeContext(priya, false, {
			siteById: async (siteId) => (siteId === main.id ? { siteId, config } : null),
			runOnSite: async (site: { siteId: string }, fn: (runtime: unknown) => Promise<unknown>) => {
				ranOn.push(site.siteId);
				return fn({ email: sitePipeline });
			},
		} as never);

		expect(ok(await handleGetOrg(ctx, priya, orgId)).inviteEmail).toBe(true);
		const result = ok(
			await handleAddMember(ctx, priya, orgId, { email: "new@example.com", role: Role.AUTHOR }),
		);

		expect(result).toEqual({ status: "invited", emailDelivery: "sent" });
		expect(getDevEmails().map((email) => email.message.to)).toEqual(["new@example.com"]);
		expect(new Set(ranOn)).toEqual(new Set([main.id]));
	});

	it("keeps the copy link and the manual email when no provider is active", async () => {
		const ctx = routeContext(priya, false);
		expect(ok(await handleGetOrg(ctx, priya, orgId)).inviteEmail).toBe(false);

		const result = ok(
			await handleAddMember(ctx, priya, orgId, { email: "new@example.com", role: Role.AUTHOR }),
		);

		expect(result.status).toBe("invited");
		expect(result.emailDelivery).toBeUndefined();
		expect(result.inviteUrl).toMatch(
			/^https:\/\/admin\.example\.com\/_emdash\/admin\/invite\/accept\?token=/,
		);
		expect(getDevEmails()).toEqual([]);
		expect(await handleSendTestInviteEmail(ctx, priya, orgId, { role: Role.AUTHOR })).toMatchObject(
			{ success: false, error: { code: "EMAIL_NOT_CONFIGURED" } },
		);
	});

	it("resending renews the invitation for 7 more days and sends it again", async () => {
		const sixDaysAgo = Date.now() - 6 * DAY;
		await inviteToOrg(controlPlane, {
			orgId,
			email: "late@example.com",
			role: Role.EDITOR,
			invitedBy: admin.id,
			now: sixDaysAgo,
		});
		const before = (await listOrgInvites(controlPlane, orgId)).find(
			(invite) => invite.email === "late@example.com",
		);

		const result = ok(
			await handleResendInvite(routeContext(priya), priya, orgId, "Late@Example.com"),
		);

		expect(result.emailDelivery).toBe("sent");
		expect(Date.parse(result.expiresAt)).toBeGreaterThan(Date.parse(before!.expiresAt) + 5 * DAY);
		const after = (await listOrgInvites(controlPlane, orgId)).find(
			(invite) => invite.email === "late@example.com",
		);
		expect(after).toMatchObject({ expiresAt: result.expiresAt, role: Role.EDITOR, expired: false });
		expect(getDevEmails()[0]!.message.to).toBe("late@example.com");
		const renewals = await new AuditRepository(db.db).findMany({ action: "org_invite_renew" });
		expect(renewals.items).toHaveLength(1);

		expect(
			await handleResendInvite(routeContext(priya), priya, orgId, "nobody@example.com"),
		).toMatchObject({ success: false, error: { code: "NOT_FOUND" } });
	});

	it("lets only people who manage the organization send, preview, or resend", async () => {
		await inviteToOrg(controlPlane, {
			orgId,
			email: "late@example.com",
			role: Role.EDITOR,
			invitedBy: admin.id,
		});
		for (const [actor, code] of [
			[ravi, "FORBIDDEN"],
			[outsider, "NOT_FOUND"],
		] as const) {
			const ctx = routeContext(actor);
			expect(
				await handleAddMember(ctx, actor, orgId, { email: "x@example.com", role: Role.ADMIN }),
			).toMatchObject({ success: false, error: { code } });
			expect(await handleResendInvite(ctx, actor, orgId, "late@example.com")).toMatchObject({
				success: false,
				error: { code },
			});
			expect(
				await handlePreviewInviteEmail(ctx, actor, orgId, { role: Role.AUTHOR }),
			).toMatchObject({ success: false, error: { code } });
			expect(
				await handleSendTestInviteEmail(ctx, actor, orgId, { role: Role.AUTHOR }),
			).toMatchObject({ success: false, error: { code } });
		}
		expect(ok(await handleGetOrg(routeContext(ravi), ravi, orgId)).inviteEmail).toBe(false);
		expect(getDevEmails()).toEqual([]);
	});

	it("previews the email without sending it, and sends the admin a test copy", async () => {
		const ctx = routeContext(priya);
		const preview = ok(
			await handlePreviewInviteEmail(ctx, priya, orgId, {
				role: Role.EDITOR,
				email: "someone@example.com",
			}),
		);
		expect(preview.canSend).toBe(true);
		expect(preview.subject).toBe("Priya invited you to Acme");
		expect(preview.html).toContain("someone@example.com");
		expect(preview.html).toContain("Editor");
		expect(getDevEmails()).toEqual([]);
		expect(await listOrgInvites(controlPlane, orgId)).toEqual([]);

		expect(ok(await handleSendTestInviteEmail(ctx, priya, orgId, { role: Role.EDITOR }))).toEqual({
			to: "priya@example.com",
			emailDelivery: "sent",
		});
		expect(getDevEmails()[0]!.message.subject).toBe("Test: Priya invited you to Acme");
	});

	it("queues a burst past the per-minute limit instead of stopping partway", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-12-03T10:00:05.000Z"));
		const ctx = routeContext(priya);
		const emails = Array.from({ length: 50 }, (_, index) => `person${index}@example.com`);
		const results: string[] = [];
		const waits: number[] = [];
		for (const email of emails) {
			for (;;) {
				const result = await handleAddMember(ctx, priya, orgId, { email, role: Role.AUTHOR });
				if (result.success) {
					results.push(result.data.emailDelivery ?? "none");
					break;
				}
				expect(result).toMatchObject({ error: { code: "RATE_LIMITED" }, status: 429 });
				const retryAfter = result.error.details?.retryAfter;
				expect(typeof retryAfter).toBe("number");
				waits.push(retryAfter as number);
				vi.setSystemTime(Date.now() + (retryAfter as number) * 1000);
			}
		}

		expect(waits).toEqual([55]);
		expect(results).toEqual(emails.map(() => "sent"));
		expect(getDevEmails()).toHaveLength(50);
		expect(await listOrgInvites(controlPlane, orgId)).toHaveLength(50);
	});

	it("adds people but holds their email once the organization's daily limit is reached", async () => {
		const perDay = INVITE_EMAIL_LIMITS.perDay;
		INVITE_EMAIL_LIMITS.perDay = 1;
		try {
			const ctx = routeContext(priya);
			ok(await handleAddMember(ctx, priya, orgId, { email: "one@example.com", role: Role.AUTHOR }));
			const held = ok(
				await handleAddMember(ctx, priya, orgId, { email: "two@example.com", role: Role.AUTHOR }),
			);
			expect(held.emailDelivery).toBe("daily_limit");
			expect(held.inviteUrl).toContain("/invite/accept?token=");
			expect(getDevEmails().map((email) => email.message.to)).toEqual(["one@example.com"]);
			expect((await listOrgInvites(controlPlane, orgId)).map((invite) => invite.email)).toEqual([
				"one@example.com",
				"two@example.com",
			]);
		} finally {
			INVITE_EMAIL_LIMITS.perDay = perDay;
		}
	});
});
