import { Badge, type BadgeVariant } from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { Release, ReleaseStatus } from "../../lib/api/releases.js";
import { formatPublishingInstantWithZone } from "../../lib/publishing-datetime.js";

const STATUS_LABELS: Record<ReleaseStatus, MessageDescriptor> = {
	open: msg`Open`,
	scheduled: msg`Scheduled`,
	publishing: msg`Publishing`,
	published: msg`Published`,
	reverted: msg`Reverted`,
};

const STATUS_VARIANTS: Record<ReleaseStatus, BadgeVariant> = {
	open: "neutral",
	scheduled: "info",
	publishing: "info",
	published: "success",
	reverted: "warning",
};

export function ReleaseStatusBadge({ status }: { status: ReleaseStatus }) {
	const { t } = useLingui();
	return <Badge variant={STATUS_VARIANTS[status]}>{t(STATUS_LABELS[status])}</Badge>;
}

/** When the release goes out, or went out, in words. */
export function useReleaseTiming() {
	const { t, i18n } = useLingui();
	return (release: Release): string => {
		if (release.status === "published" && release.publishedAt) {
			return t`Published ${formatPublishingInstantWithZone(release.publishedAt, i18n.locale)}`;
		}
		if (release.status === "reverted" && release.revertedAt) {
			return t`Reverted ${formatPublishingInstantWithZone(release.revertedAt, i18n.locale)}`;
		}
		if (release.type === "scheduled" && release.scheduledAt) {
			return release.status === "scheduled"
				? t`Publishes ${formatPublishingInstantWithZone(release.scheduledAt, i18n.locale)}`
				: t`Planned for ${formatPublishingInstantWithZone(release.scheduledAt, i18n.locale)}`;
		}
		return release.type === "asap" ? t`As soon as it's ready` : t`Undecided`;
	};
}
