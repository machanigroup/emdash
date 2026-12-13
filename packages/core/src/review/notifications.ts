import type { Kysely } from "kysely";

import { after } from "../after.js";
import { escapeHtml } from "../api/escape.js";
import type { SiteUrlConfig } from "../api/public-url.js";
import { getSiteBaseUrl } from "../api/site-url.js";
import { ContentRepository } from "../database/repositories/content.js";
import { ReviewRepository } from "../database/repositories/review.js";
import type { Database } from "../database/types.js";
import { entryTitle } from "../editorial/notifications.js";
import { NotificationRepository } from "../notifications/repository.js";
import type { EmailPipeline } from "../plugins/email.js";
import type { EmailMessage } from "../plugins/types.js";
import { chunks, SQL_BATCH_SIZE } from "../utils/chunks.js";
import { loadReviewSettings } from "./settings.js";
import { isEligibleReviewer, isOwnWork } from "./state.js";

const NOTIFICATION_SOURCE = "emdash-review";
const MAX_REASON_LENGTH = 500;
const CRLF_RE = /[\r\n]+/g;

export type ReviewEventKind = "review_requested" | "review_approved" | "review_changes_requested";

export interface ReviewEvent {
	kind: ReviewEventKind;
	collection: string;
	entryId: string;
	actorId: string;
	/** The editorial thread holding a "request changes" reason. */
	threadId?: string | null;
	reason?: string;
	approvals?: number;
	required?: number;
}

/**
 * One in-app notification, shaped for a per-site notifications inbox. Pass an
 * {@link ReviewInbox} to {@link deliverReviewNotifications} to store them.
 */
export interface ReviewInboxNotification {
	userId: string;
	kind: ReviewEventKind;
	actorId: string;
	collection: string;
	entryId: string;
	threadId: string | null;
	subject: string;
	excerpt: string | null;
	data: Record<string, unknown>;
}

export type ReviewInbox = (notifications: ReviewInboxNotification[]) => Promise<unknown>;

/** Stores review notifications in the site's in-app inbox, on that site's database. */
export function reviewInbox(db: Kysely<Database>): ReviewInbox {
	return (notifications) => new NotificationRepository(db).create(notifications);
}

interface Recipient {
	id: string;
	email: string;
	emailVerified: boolean;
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

function toRecipient(row: {
	id: string;
	email: string;
	email_verified: number;
	role: number;
}): Recipient & { role: number } {
	return {
		id: row.id,
		email: row.email,
		emailVerified: row.email_verified === 1,
		role: row.role,
	};
}

async function activeUsers(
	db: Kysely<Database>,
	filter: { ids?: string[]; roles?: number[] },
): Promise<Array<Recipient & { role: number }>> {
	const found: Array<Recipient & { role: number }> = [];
	const base = () =>
		db
			.selectFrom("users")
			.select(["id", "email", "email_verified", "role"])
			.where("disabled", "=", 0);
	if (filter.ids) {
		for (const batch of chunks([...new Set(filter.ids)], SQL_BATCH_SIZE)) {
			// oxlint-disable-next-line no-await-in-loop -- batches keep each query under the bound-parameter limit
			const rows = await base().where("id", "in", batch).execute();
			found.push(...rows.map(toRecipient));
		}
	} else if (filter.roles && filter.roles.length > 0) {
		const rows = await base().where("role", "in", filter.roles).execute();
		found.push(...rows.map(toRecipient));
	}
	return found;
}

/** Who an event concerns: reviewers for a submission, the author and submitter otherwise. */
export async function reviewRecipients(
	db: Kysely<Database>,
	event: ReviewEvent,
): Promise<Recipient[]> {
	const item = await new ContentRepository(db).findByIdOrSlugIncludingTrashed(
		event.collection,
		event.entryId,
	);
	if (!item) return [];
	const request = await new ReviewRepository(db).findRequest(event.collection, item.id);
	let candidates: Array<Recipient & { role: number }>;
	if (event.kind === "review_requested") {
		const settings = await loadReviewSettings(db);
		const named = settings.collectionReviewers[event.collection];
		candidates = (
			await activeUsers(db, named?.length ? { ids: named } : { roles: settings.approverRoles })
		).filter(
			(user) =>
				isEligibleReviewer(settings, user, event.collection) &&
				(settings.allowSelfApproval || !isOwnWork(item, request, user.id)),
		);
	} else {
		const ids = [item.authorId, request?.submittedBy].filter(
			(id): id is string => typeof id === "string" && id.length > 0,
		);
		candidates = await activeUsers(db, { ids });
	}
	return candidates.filter((user) => user.id !== event.actorId);
}

export interface ReviewEmail {
	to: string;
	kind: ReviewEventKind;
	actorName: string;
	entryTitle: string;
	link: string;
	reason?: string;
	approvals?: number;
	required?: number;
}

export function buildReviewEmail(data: ReviewEmail): EmailMessage {
	const title = data.entryTitle;
	let subject: string;
	let lead: string;
	if (data.kind === "review_requested") {
		subject = `Review requested: "${title}"`;
		lead = `${data.actorName} asked for a review of "${title}".`;
	} else if (data.kind === "review_approved") {
		const progress =
			data.approvals !== undefined && data.required !== undefined
				? ` (${data.approvals} of ${data.required} approvals)`
				: "";
		subject = `"${title}" was approved${progress}`;
		lead = `${data.actorName} approved "${title}"${progress}.`;
	} else {
		subject = `Changes requested on "${title}"`;
		lead = `${data.actorName} asked for changes to "${title}".`;
	}
	subject = subject.replace(CRLF_RE, " ");
	const reason = data.reason ? shorten(data.reason, MAX_REASON_LENGTH) : "";
	const action = data.kind === "review_requested" ? "Review it" : "Open the entry";

	const text = [lead, ...(reason ? ["", reason] : []), "", `${action}: ${data.link}`].join("\n");
	const html = [
		`<p>${escapeHtml(lead)}</p>`,
		...(reason
			? [
					`<blockquote style="border-left:3px solid #ccc;padding-left:12px;margin:12px 0;color:#555;white-space:pre-wrap">${escapeHtml(reason)}</blockquote>`,
				]
			: []),
		`<p><a href="${escapeHtml(data.link)}">${escapeHtml(action)}</a></p>`,
	].join("\n");
	return { to: data.to, subject, text, html };
}

/**
 * Tells the people a review event concerns, by email when the site can send it
 * and through `inbox` when one is given. Returns the number of emails sent.
 */
export async function deliverReviewNotifications(
	db: Kysely<Database>,
	channels: { email: EmailPipeline | null; inbox?: ReviewInbox; adminBaseUrl: string },
	event: ReviewEvent,
): Promise<number> {
	const recipients = await reviewRecipients(db, event);
	if (recipients.length === 0) return 0;

	const actor = await db
		.selectFrom("users")
		.select(["name"])
		.where("id", "=", event.actorId)
		.executeTakeFirst();
	const actorName = actor?.name?.trim() || "A teammate";
	const title = await entryTitle(db, event.collection, event.entryId);
	const base = `${channels.adminBaseUrl}/admin/content/${encodeURIComponent(event.collection)}/${encodeURIComponent(event.entryId)}`;
	const link = event.threadId ? `${base}?thread=${encodeURIComponent(event.threadId)}` : base;

	if (channels.inbox) {
		try {
			await channels.inbox(
				recipients.map((user) => ({
					userId: user.id,
					kind: event.kind,
					actorId: event.actorId,
					collection: event.collection,
					entryId: event.entryId,
					threadId: event.threadId ?? null,
					subject: title,
					excerpt: event.reason ? shorten(event.reason, MAX_REASON_LENGTH) : null,
					data: {
						...(event.approvals !== undefined ? { approvals: event.approvals } : {}),
						...(event.required !== undefined ? { required: event.required } : {}),
					},
				})),
			);
		} catch (error) {
			console.error("[review] in-app notifications failed:", error);
		}
	}

	const email = channels.email;
	if (!email?.isAvailable()) return 0;
	let sent = 0;
	for (const user of recipients) {
		if (!user.emailVerified || !user.email) continue;
		try {
			// oxlint-disable-next-line no-await-in-loop -- one message per recipient, sent in turn
			await email.send(
				buildReviewEmail({
					to: user.email,
					kind: event.kind,
					actorName,
					entryTitle: title,
					link,
					reason: event.reason,
					approvals: event.approvals,
					required: event.required,
				}),
				NOTIFICATION_SOURCE,
			);
			sent += 1;
		} catch (error) {
			console.error("[review] notification email failed:", error);
		}
	}
	return sent;
}

/** Sends a review event's notifications after the response. */
export function queueReviewNotifications(
	context: {
		db: Kysely<Database>;
		email: EmailPipeline | null;
		request: Request;
		config?: SiteUrlConfig;
		inbox?: ReviewInbox;
	},
	event: ReviewEvent,
): void {
	const { db, email, request, config, inbox } = context;
	if (!inbox && !email?.isAvailable()) return;
	after(async () => {
		try {
			const adminBaseUrl = await getSiteBaseUrl(db, request, config);
			await deliverReviewNotifications(db, { email, inbox, adminBaseUrl }, event);
		} catch (error) {
			console.error("[review] notifications failed:", error);
		}
	});
}
