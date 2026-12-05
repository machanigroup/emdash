import type { Kysely } from "kysely";

import { after } from "../after.js";
import { editorialMinRole } from "../api/authorize.js";
import { escapeHtml } from "../api/escape.js";
import type { SiteUrlConfig } from "../api/public-url.js";
import { getSiteBaseUrl } from "../api/site-url.js";
import { TaskRepository, type Task } from "../database/repositories/tasks.js";
import type { Database } from "../database/types.js";
import type { EmailSender, SiteServices } from "../multisite/site-services.js";
import { NotificationRepository } from "../notifications/repository.js";
import type { EmailPipeline } from "../plugins/email.js";
import type { EmailMessage } from "../plugins/types.js";
import { getRequestContext } from "../request-context.js";
import { chunks, SQL_BATCH_SIZE } from "../utils/chunks.js";

const NOTIFICATION_SOURCE = "emdash-tasks";
const MAX_EXCERPT_LENGTH = 500;
const MAX_SUBJECT_LENGTH = 200;
const REMINDER_BATCH = 100;
const CRLF_RE = /[\r\n]+/g;
const DAY_MS = 24 * 60 * 60 * 1000;

export type TaskEventKind = "task_assigned" | "task_completed" | "task_due" | "task_overdue";

export interface TaskEvent {
	kind: TaskEventKind;
	task: Task;
	/** Who caused it, or null for a reminder. */
	actorId: string | null;
}

/** Where task links point: the admin host with the site named, or the site's own admin. */
export type TaskLinkBase = { adminBaseUrl: string } | { adminUrl: string; siteId: string };

export function taskLink(base: TaskLinkBase, taskId: string): string {
	if ("adminBaseUrl" in base) {
		return `${base.adminBaseUrl}/admin/for-me?task=${encodeURIComponent(taskId)}`;
	}
	const url = new URL("/_emdash/admin/for-me", base.adminUrl);
	url.searchParams.set("site", base.siteId);
	url.searchParams.set("task", taskId);
	return url.href;
}

/** The UTC calendar date of `at`, plus `days`. */
export function calendarDate(at: Date, days = 0): string {
	return new Date(at.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Cuts `text` to `max` characters, counting code points so a pair is never split. */
function shorten(text: string, max: number): string {
	let count = 0;
	let end = 0;
	for (const character of text) {
		if (count === max) return `${text.slice(0, end)}…`;
		count += 1;
		end += character.length;
	}
	return text;
}

/** Who an event is for: the assignee, or for a completion the creator. Never the actor. */
export function taskEventRecipient(event: TaskEvent): string | null {
	const id = event.kind === "task_completed" ? event.task.createdBy : event.task.assigneeId;
	if (!id || id === event.actorId) return null;
	return id;
}

export interface TaskEmail {
	to: string;
	kind: TaskEventKind;
	actorName: string;
	title: string;
	dueDate: string | null;
	description: string | null;
	link: string;
}

export function buildTaskEmail(data: TaskEmail): EmailMessage {
	const title = data.title;
	let subject: string;
	let lead: string;
	if (data.kind === "task_assigned") {
		subject = `New task: "${title}"`;
		lead = `${data.actorName} assigned you "${title}"${data.dueDate ? `, due ${data.dueDate}` : ""}.`;
	} else if (data.kind === "task_completed") {
		subject = `Done: "${title}"`;
		lead = `${data.actorName} marked "${title}" as done.`;
	} else if (data.kind === "task_due") {
		subject = `Due tomorrow: "${title}"`;
		lead = `"${title}" is due tomorrow (${data.dueDate ?? ""}).`;
	} else {
		subject = `Overdue: "${title}"`;
		lead = `"${title}" was due ${data.dueDate ?? ""} and is still open.`;
	}
	subject = subject.replace(CRLF_RE, " ");
	const note = data.description ? shorten(data.description, MAX_EXCERPT_LENGTH) : "";
	const text = [lead, ...(note ? ["", note] : []), "", `Open the task: ${data.link}`].join("\n");
	const html = [
		`<p>${escapeHtml(lead)}</p>`,
		...(note
			? [
					`<blockquote style="border-left:3px solid #ccc;padding-left:12px;margin:12px 0;color:#555;white-space:pre-wrap">${escapeHtml(note)}</blockquote>`,
				]
			: []),
		`<p><a href="${escapeHtml(data.link)}">Open the task</a></p>`,
	].join("\n");
	return { to: data.to, subject, text, html };
}

interface Recipient {
	id: string;
	email: string;
	emailVerified: boolean;
}

async function activeRecipients(
	db: Kysely<Database>,
	ids: string[],
	site?: SiteServices,
): Promise<Map<string, Recipient>> {
	let wanted = [...new Set(ids)];
	if (site && wanted.length > 0) {
		const access = await site.refreshAccounts(db, wanted);
		wanted = wanted.filter((id) => (access.get(id) ?? 0) >= editorialMinRole());
	}
	const found = new Map<string, Recipient>();
	for (const batch of chunks(wanted, SQL_BATCH_SIZE)) {
		// oxlint-disable-next-line no-await-in-loop -- batches keep each query under the bound-parameter limit
		const rows = await db
			.selectFrom("users")
			.select(["id", "email", "email_verified", "role"])
			.where("id", "in", batch)
			.where("disabled", "=", 0)
			.execute();
		for (const row of rows) {
			if (row.role < editorialMinRole()) continue;
			found.set(row.id, { id: row.id, email: row.email, emailVerified: row.email_verified === 1 });
		}
	}
	return found;
}

async function actorName(db: Kysely<Database>, actorId: string | null): Promise<string> {
	if (!actorId) return "EmDash";
	const row = await db
		.selectFrom("users")
		.select("name")
		.where("id", "=", actorId)
		.executeTakeFirst();
	return row?.name?.trim() || "A teammate";
}

export interface TaskDeliveryChannels {
	/** Sends through the site's own pipeline, or null when it has none. */
	email: EmailSender | null;
	/** Where links point, or null when emails can't link anywhere and are skipped. */
	link: TaskLinkBase | null;
	site?: SiteServices;
}

/**
 * Tells the people task events concern: an in-app notification for each, and
 * an email for each with a verified address when the site, or on a multi-site
 * deployment the main site, can send email. Returns how many of each.
 */
export async function deliverTaskNotifications(
	db: Kysely<Database>,
	channels: TaskDeliveryChannels,
	events: TaskEvent[],
): Promise<{ notified: number; emailed: number }> {
	const targets = events.flatMap((event) => {
		const userId = taskEventRecipient(event);
		return userId ? [{ event, userId }] : [];
	});
	if (targets.length === 0) return { notified: 0, emailed: 0 };
	const recipients = await activeRecipients(
		db,
		targets.map((target) => target.userId),
		channels.site,
	);
	const deliverable = targets.filter((target) => recipients.has(target.userId));
	if (deliverable.length === 0) return { notified: 0, emailed: 0 };

	await new NotificationRepository(db).create(
		deliverable.map(({ event, userId }) => ({
			userId,
			kind: event.kind,
			actorId: event.actorId,
			collection: event.task.collection,
			entryId: event.task.entryId,
			subject: shorten(event.task.title, MAX_SUBJECT_LENGTH),
			excerpt: event.task.description ? shorten(event.task.description, MAX_EXCERPT_LENGTH) : null,
			data: { taskId: event.task.id, dueDate: event.task.dueDate },
		})),
	);

	const send = channels.email ?? (await channels.site?.fallbackEmail()) ?? null;
	if (!send || !channels.link) return { notified: deliverable.length, emailed: 0 };
	const names = new Map<string | null, string>();
	let emailed = 0;
	for (const { event, userId } of deliverable) {
		const recipient = recipients.get(userId)!;
		if (!recipient.emailVerified || !recipient.email) continue;
		if (!names.has(event.actorId)) {
			// oxlint-disable-next-line no-await-in-loop -- one lookup per distinct actor
			names.set(event.actorId, await actorName(db, event.actorId));
		}
		try {
			// oxlint-disable-next-line no-await-in-loop -- one message at a time, so one failure doesn't stop the rest
			await send(
				buildTaskEmail({
					to: recipient.email,
					kind: event.kind,
					actorName: names.get(event.actorId)!,
					title: event.task.title,
					dueDate: event.task.dueDate,
					description: event.task.description,
					link: taskLink(channels.link, event.task.id),
				}),
				NOTIFICATION_SOURCE,
			);
			emailed += 1;
		} catch (error) {
			console.error("[tasks] notification email failed:", error);
		}
	}
	return { notified: deliverable.length, emailed };
}

/** Notifies the people task events concern after the response. */
export function queueTaskNotifications(
	context: {
		db: Kysely<Database>;
		email: EmailPipeline | null;
		request: Request;
		config?: SiteUrlConfig;
	},
	events: TaskEvent[],
): void {
	if (!events.some((event) => taskEventRecipient(event) !== null)) return;
	const { db, email, request, config } = context;
	const site = getRequestContext()?.siteServices;
	const own: EmailSender | null = email?.isAvailable()
		? (message, source) => email.send(message, source)
		: null;
	after(async () => {
		try {
			const link: TaskLinkBase =
				site?.adminUrl && site
					? { adminUrl: site.adminUrl, siteId: site.siteId }
					: { adminBaseUrl: await getSiteBaseUrl(db, request, config) };
			await deliverTaskNotifications(db, { email: own, link, site }, events);
		} catch (error) {
			console.error("[tasks] notifications failed:", error);
		}
	});
}

/**
 * Sends each open task's "due tomorrow" reminder on the day before it is due,
 * and its "overdue" reminder once the due date has passed, each once. Dates
 * are UTC calendar dates. Returns how many reminders were written.
 */
export async function sendTaskReminders(
	db: Kysely<Database>,
	channels: TaskDeliveryChannels,
	now: Date,
): Promise<number> {
	const repo = new TaskRepository(db);
	const today = calendarDate(now);
	const tomorrow = calendarDate(now, 1);
	const at = now.toISOString();
	const [due, overdue] = await Promise.all([
		repo.dueWithoutReminder(tomorrow, REMINDER_BATCH),
		repo.overdueWithoutReminder(today, REMINDER_BATCH),
	]);
	if (due.length === 0 && overdue.length === 0) return 0;
	// Marked first, so a failure below never repeats a reminder.
	await repo.markReminded(
		due.map((task) => task.id),
		"due",
		at,
	);
	await repo.markReminded(
		overdue.map((task) => task.id),
		"overdue",
		at,
	);
	const events: TaskEvent[] = [
		...due.map((task) => ({ kind: "task_due" as const, task, actorId: null })),
		...overdue.map((task) => ({ kind: "task_overdue" as const, task, actorId: null })),
	];
	const { notified } = await deliverTaskNotifications(db, channels, events);
	return notified;
}
