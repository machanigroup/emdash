import type { SiteHealth } from "./api/multisite-ops.js";

/** Problems worth flagging on a site's row; empty when the site looks healthy. */
export function siteHealthProblems(
	site: SiteHealth,
): Array<"database" | "webhook" | "backup" | "media" | "scheduled"> {
	if (site.status !== "active") return [];
	if (!site.database.reachable) return ["database"];
	const problems: Array<"database" | "webhook" | "backup" | "media" | "scheduled"> = [];
	if (site.lastWebhook?.status === "failed") problems.push("webhook");
	if (site.backup && !site.backup.lastAt) problems.push("backup");
	if (site.media?.unregisteredFiles) problems.push("media");
	if (site.scheduled && (site.scheduled.overdue > 0 || site.scheduled.rejected > 0)) {
		problems.push("scheduled");
	}
	return problems;
}
