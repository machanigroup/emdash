/**
 * Invitations: who was invited and whether their email went out, and, when no email provider is active, the compose
 * links that write the message to send from the admin's own email.
 */

import { ApiResponseError, type InviteEmailDelivery } from "../../lib/api";

export interface InviteResult {
	email: string;
	status: "added" | "invited" | "failed";
	inviteUrl?: string;
	/** What happened to the invitation email; absent when no email provider is active. */
	emailDelivery?: InviteEmailDelivery;
	error?: string;
}

/** Seconds to wait before trying again, when the server refused a request for sending too many emails this minute. */
export function rateLimitRetryAfter(error: unknown): number | null {
	if (!(error instanceof ApiResponseError) || error.code !== "RATE_LIMITED") return null;
	const retryAfter = error.details?.retryAfter;
	return typeof retryAfter === "number" && retryAfter > 0 ? retryAfter : null;
}

const SEPARATORS = /[\s,;]+/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Addresses typed or pasted one per line or comma-separated: the valid ones (lower-cased, without repeats) and the rest. */
export function parseEmailList(text: string): { valid: string[]; invalid: string[] } {
	const valid = new Set<string>();
	const invalid: string[] = [];
	for (const entry of text.split(SEPARATORS)) {
		const email = entry.trim().replace(/^<|>$/g, "").toLowerCase();
		if (!email) continue;
		if (EMAIL.test(email)) valid.add(email);
		else invalid.push(entry.trim());
	}
	return { valid: [...valid], invalid };
}

/** Gmail's compose window, filled in. Several people go in Bcc, so nobody sees the others' addresses. */
export function gmailComposeUrl(recipients: string[], subject: string, body: string): string {
	const params = new URLSearchParams({ view: "cm", fs: "1" });
	params.set(recipients.length === 1 ? "to" : "bcc", recipients.join(","));
	params.set("su", subject);
	params.set("body", body);
	return `https://mail.google.com/mail/?${params.toString()}`;
}

/** The same message for the default email app. */
export function mailtoUrl(recipients: string[], subject: string, body: string): string {
	const to = recipients.length === 1 ? encodeURIComponent(recipients[0]!) : "";
	const bcc = recipients.length > 1 ? `bcc=${encodeURIComponent(recipients.join(","))}&` : "";
	return `mailto:${to}?${bcc}subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
