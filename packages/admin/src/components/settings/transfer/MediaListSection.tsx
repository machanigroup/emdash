import { LinkButton } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { DownloadSimple } from "@phosphor-icons/react";

import { MEDIA_LIST_CSV_URL } from "../../../lib/api/multisite-ops.js";
import { SettingRow, SettingsSection } from "../SettingsLayout.js";

export function MediaListSection() {
	const { t } = useLingui();
	return (
		<SettingsSection
			title={t`Media list`}
			description={t`Download a spreadsheet of this site's media library, with each file's public address, for handover, audits, and offline backups.`}
		>
			<SettingRow>
				<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
					<p className="text-sm leading-5 text-pretty text-kumo-subtle">
						{t`One row per file: its name, address, type, size, dimensions, alt text, and caption.`}
					</p>
					<LinkButton href={MEDIA_LIST_CSV_URL} variant="secondary" icon={<DownloadSimple />}>
						{t`Download media list (CSV)`}
					</LinkButton>
				</div>
			</SettingRow>
		</SettingsSection>
	);
}
