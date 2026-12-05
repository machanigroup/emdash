/**
 * GET /_emdash/api/multisite/audit
 *
 * The audit history recorded on every site, newest first, filterable by
 * organization, site, user, collection, action and date. With `format=csv`,
 * downloads the matching entries as CSV. Deployment Admins only.
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { unwrapResult } from "#api/error.js";
import {
	AUDIT_PAGE_MAX,
	auditCsv,
	type CrossSiteAuditEntry,
	handleCrossSiteAudit,
} from "#api/handlers/multisite-ops.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { crossSiteAuditQuery } from "#api/schemas.js";

/** Rows in one CSV download. Narrow the dates to export more. */
const CSV_MAX_ROWS = 10_000;

export const GET: APIRoute = async ({ url, locals, request }) => {
	const scoped = multiSiteRequest(locals, "audit:read", request);
	if (scoped instanceof Response) return scoped;
	const query = parseQuery(url, crossSiteAuditQuery);
	if (isParseError(query)) return query;
	const { format, ...filters } = query;

	if (format === "json") {
		const response = unwrapResult(await handleCrossSiteAudit(scoped.ctx, scoped.actor, filters));
		response.headers.set("Cache-Control", "private, no-store");
		return response;
	}

	const rows: CrossSiteAuditEntry[] = [];
	let cursor = filters.cursor;
	let truncated = false;
	for (;;) {
		// oxlint-disable-next-line no-await-in-loop -- each page needs the previous cursor
		const page = await handleCrossSiteAudit(scoped.ctx, scoped.actor, {
			...filters,
			cursor,
			limit: AUDIT_PAGE_MAX,
		});
		if (!page.success) return unwrapResult(page);
		rows.push(...page.data.items);
		cursor = page.data.nextCursor;
		if (!cursor) break;
		if (rows.length >= CSV_MAX_ROWS) {
			truncated = true;
			break;
		}
	}
	if (rows.length > CSV_MAX_ROWS) {
		rows.length = CSV_MAX_ROWS;
		truncated = true;
	}
	const stamp = new Date().toISOString().slice(0, 10);
	return new Response(auditCsv(rows), {
		status: 200,
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": `attachment; filename="audit-history-${stamp}.csv"`,
			"Cache-Control": "private, no-store",
			"X-Content-Type-Options": "nosniff",
			...(truncated ? { "X-EmDash-Truncated": "true" } : {}),
		},
	});
};
