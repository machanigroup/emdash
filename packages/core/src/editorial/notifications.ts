import type { Kysely } from "kysely";

import { after } from "../after.js";
import { editorialMinRole } from "../api/authorize.js";
import { overlayDraft } from "../api/content-save.js";
import { escapeHtml } from "../api/escape.js";
import type { SiteUrlConfig } from "../api/public-url.js";
import { getSiteBaseUrl } from "../api/site-url.js";
import { ContentRepository } from "../database/repositories/content.js";
import {
	EditorialThreadRepository,
	type EditorialComment,
	type EditorialThread,
} from "../database/repositories/editorial-threads.js";
import { RevisionRepository } from "../database/repositories/revision.js";
import type { Database } from "../database/types.js";
import type { EmailSender, SiteServices } from "../multisite/site-services.js";
import { NotificationRepository } from "../notifications/repository.js";
import type { EmailPipeline } from "../plugins/email.js";
import type { EmailMessage } from "../plugins/types.js";
import { getRequestContext } from "../request-context.js";
import {
	extractMentions,
	findEditorialUsers,
	renderMentions,
	type EditorialUser,
} from "./mentions.js";

const NOTIFICATION_SOURCE = "emdash-editorial";
const MAX_EXCERPT_LENGTH = 500;
const MAX_SUBJECT_LENGTH = 200;
const CRLF_RE = /[\r\n]+/g;

export interface EditorialCommentCreated {
	threadId: string;
	commentId: string;
	/** Set when an edit added mentions: only these users are emailed. */
	addedMentions?: string[];
}

export interface EditorialNotificationEmail {
	to: string;
	authorName: string;
	mentioned: boolean;
	entryTitle: string;
	excerpt: string;
	link: string;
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

export function buildEditorialNotificationEmail(data: EditorialNotificationEmail): EmailMessage {
	const subject = (
		data.mentioned
			? `${data.authorName} mentioned you on "${data.entryTitle}"`
			: `${data.authorName} commented on "${data.entryTitle}"`
	).replace(CRLF_RE, " ");
	const excerpt = shorten(data.excerpt, MAX_EXCERPT_LENGTH);
	const action = data.mentioned ? "mentioned you in a comment on" : "commented on";

	const text = [
		`${data.authorName} ${action} "${data.entryTitle}":`,
		"",
		excerpt,
		"",
		`View the thread: ${data.link}`,
	].join("\n");
	const html = [
		`<p><strong>${escapeHtml(data.authorName)}</strong> ${action} &ldquo;${escapeHtml(data.entryTitle)}&rdquo;:</p>`,
		`<blockquote style="border-left:3px solid #ccc;padding-left:12px;margin:12px 0;color:#555;white-space:pre-wrap">${escapeHtml(excerpt)}</blockquote>`,
		`<p><a href="${escapeHtml(data.link)}">View the thread</a></p>`,
	].join("\n");

	return { to: data.to, subject, text, html };
}

/** The entry's title as its draft shows it, falling back to its slug. */
export async function entryTitle(db: Kysely<Database>, collection: string, entryId: string) {
	const collectionRow = await db
		.selectFrom("_emdash_collections")
		.select(["title_field", "label_singular"])
		.where("slug", "=", collection)
		.executeTakeFirst();
	const item = await new ContentRepository(db).findByIdOrSlugIncludingTrashed(collection, entryId);
	const draft = item?.draftRevisionId
		? await new RevisionRepository(db).findById(item.draftRevisionId)
		: null;
	const { data, slug } = item ? overlayDraft(item, draft?.data) : { data: {}, slug: null };
	for (const key of [collectionRow?.title_field, "title", "name"]) {
		const value = key ? data[key] : undefined;
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return slug || `${collectionRow?.label_singular ?? collection} entry`;
}

interface EditorialRecipients {
	thread: EditorialThread;
	comment: EditorialComment;
	authorId: string;
	mentioned: Set<string>;
	/** People to notify, each allowed to take part in editorial threads. */
	recipients: EditorialUser[];
	names: Map<string, string>;
}

/**
 * The people a new comment concerns: users it mentions and earlier
 * participants in its thread, except its author and anyone who can no longer
 * comment. For an edit, only the users it newly mentions. On a multi-site
 * site, each person's access is rechecked with the control plane first.
 */
async function editorialRecipients(
	db: Kysely<Database>,
	input: EditorialCommentCreated,
	site?: SiteServices,
): Promise<EditorialRecipients | null> {
	const thread = await new EditorialThreadRepository(db).getThread(input.threadId);
	const comment = thread?.comments.find((candidate) => candidate.id === input.commentId);
	if (!thread || !comment?.author || comment.deletedAt !== null) return null;
	const authorId = comment.author.id;

	const mentioned = new Set(extractMentions(comment.body));
	let recipientIds: Set<string>;
	if (input.addedMentions) {
		recipientIds = new Set(input.addedMentions.filter((id) => mentioned.has(id)));
	} else {
		recipientIds = new Set(mentioned);
		if (thread.createdBy) recipientIds.add(thread.createdBy);
		for (const earlier of thread.comments) {
			if (earlier.id === comment.id) break;
			if (earlier.author && earlier.deletedAt === null) recipientIds.add(earlier.author.id);
		}
	}
	recipientIds.delete(authorId);
	if (recipientIds.size === 0) return null;

	if (site) {
		const access = await site.refreshAccounts(db, recipientIds);
		for (const id of recipientIds) {
			if ((access.get(id) ?? 0) < editorialMinRole()) recipientIds.delete(id);
		}
		if (recipientIds.size === 0) return null;
	}

	const users = await findEditorialUsers(db, [...recipientIds, ...mentioned, authorId]);
	const recipients: EditorialUser[] = [];
	for (const id of recipientIds) {
		const user = users.get(id);
		if (user?.canComment) recipients.push(user);
	}
	if (recipients.length === 0) return null;

	const names = new Map<string, string>();
	for (const user of users.values()) names.set(user.id, user.name?.trim() || "a teammate");
	return { thread, comment, authorId, mentioned, recipients, names };
}

/** Where a thread's notifications link: the admin host with the site named, or the site's own admin. */
export type EditorialLinkBase = { adminBaseUrl: string } | { adminUrl: string; siteId: string };

export function editorialThreadLink(
	base: EditorialLinkBase,
	thread: { collection: string; entryId: string; id: string },
): string {
	const path = `/admin/content/${encodeURIComponent(thread.collection)}/${encodeURIComponent(thread.entryId)}`;
	if ("adminBaseUrl" in base) {
		return `${base.adminBaseUrl}${path}?thread=${encodeURIComponent(thread.id)}`;
	}
	const url = new URL(`/_emdash${path}`, base.adminUrl);
	url.searchParams.set("site", base.siteId);
	url.searchParams.set("thread", thread.id);
	return url.href;
}

/**
 * Writes an in-app notification for each person a new comment concerns:
 * `mention` when it mentions them, otherwise `reply`. Returns how many were
 * written.
 */
async function recordNotifications(
	db: Kysely<Database>,
	found: EditorialRecipients,
	title: string,
	excerpt: string,
): Promise<number> {
	const { thread, comment, authorId, mentioned, recipients } = found;
	await new NotificationRepository(db).create(
		recipients.map((user) => ({
			userId: user.id,
			kind: mentioned.has(user.id) ? "mention" : "reply",
			actorId: authorId,
			collection: thread.collection,
			entryId: thread.entryId,
			threadId: thread.id,
			commentId: comment.id,
			subject: shorten(title, MAX_SUBJECT_LENGTH),
			excerpt: shorten(excerpt, MAX_EXCERPT_LENGTH),
		})),
	);
	return recipients.length;
}

async function sendEmails(
	found: EditorialRecipients,
	send: EmailSender,
	title: string,
	excerpt: string,
	link: string,
): Promise<number> {
	const authorName = found.names.get(found.authorId) ?? "Someone";
	let sent = 0;
	for (const user of found.recipients) {
		if (!user.emailVerified || !user.email) continue;
		try {
			// oxlint-disable-next-line no-await-in-loop -- one message at a time, so one failure doesn't stop the rest
			await send(
				buildEditorialNotificationEmail({
					to: user.email,
					authorName,
					mentioned: found.mentioned.has(user.id),
					entryTitle: title,
					excerpt,
					link,
				}),
				NOTIFICATION_SOURCE,
			);
			sent += 1;
		} catch (error) {
			console.error("[editorial] notification email failed:", error);
		}
	}
	return sent;
}

/**
 * Emails the people a new comment concerns (see `editorialRecipients`) who
 * have a verified address. Returns the number of emails sent.
 */
export async function sendEditorialCommentNotifications(
	db: Kysely<Database>,
	email: EmailPipeline,
	input: EditorialCommentCreated & { adminBaseUrl: string },
): Promise<number> {
	if (!email.isAvailable()) return 0;
	const found = await editorialRecipients(db, input);
	if (!found) return 0;
	const title = await entryTitle(db, found.thread.collection, found.thread.entryId);
	const excerpt = renderMentions(found.comment.body, found.names);
	return sendEmails(
		found,
		(message, source) => email.send(message, source),
		title,
		excerpt,
		editorialThreadLink({ adminBaseUrl: input.adminBaseUrl }, found.thread),
	);
}

/**
 * Notifies the people a new comment concerns: an in-app notification for
 * each, and an email for each with a verified address when the site, or on
 * a multi-site deployment the main site, can send email.
 */
export async function deliverEditorialCommentNotifications(
	db: Kysely<Database>,
	deps: {
		/** Sends through the site's own pipeline, or null when it has no provider. */
		email: EmailSender | null;
		/** Resolves the site's admin URL, for links when there's no shared admin host. */
		adminBaseUrl: () => Promise<string>;
		site?: SiteServices;
	},
	input: EditorialCommentCreated,
): Promise<{ notified: number; emailed: number }> {
	const found = await editorialRecipients(db, input, deps.site);
	if (!found) return { notified: 0, emailed: 0 };
	const title = await entryTitle(db, found.thread.collection, found.thread.entryId);
	const excerpt = renderMentions(found.comment.body, found.names);
	const notified = await recordNotifications(db, found, title, excerpt);

	const send = deps.email ?? (await deps.site?.fallbackEmail()) ?? null;
	if (!send) return { notified, emailed: 0 };
	const adminUrl = deps.site?.adminUrl;
	const link = editorialThreadLink(
		adminUrl && deps.site
			? { adminUrl, siteId: deps.site.siteId }
			: { adminBaseUrl: await deps.adminBaseUrl() },
		found.thread,
	);
	return { notified, emailed: await sendEmails(found, send, title, excerpt, link) };
}

/** Notifies the people a new comment concerns after the response. */
export function queueEditorialCommentNotifications(
	context: {
		db: Kysely<Database>;
		email: EmailPipeline | null;
		request: Request;
		config?: SiteUrlConfig;
	},
	created: EditorialCommentCreated,
): void {
	const { db, email, request, config } = context;
	const site = getRequestContext()?.siteServices;
	const own: EmailSender | null = email?.isAvailable()
		? (message, source) => email.send(message, source)
		: null;
	after(async () => {
		try {
			await deliverEditorialCommentNotifications(
				db,
				{ email: own, adminBaseUrl: () => getSiteBaseUrl(db, request, config), site },
				created,
			);
		} catch (error) {
			console.error("[editorial] notifications failed:", error);
		}
	});
}
