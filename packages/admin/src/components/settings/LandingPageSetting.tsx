import { Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { House, WarningCircle, X } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchContent, fetchManifest, type LandingPageReference } from "../../lib/api";
import { getEntryTitle } from "../../lib/entryTitle.js";
import { ContentPickerModal, type PickedContentEntry } from "../ContentPickerModal.js";
import { SettingRow, SettingsSection } from "./SettingsLayout.js";

interface LandingPageSettingProps {
	value: LandingPageReference | null | undefined;
	onChange: (value: LandingPageReference | null) => void;
	canChange: boolean;
}

/** Settings → General: the entry the Landing page item opens. */
export function LandingPageSetting({ value, onChange, canChange }: LandingPageSettingProps) {
	const { t } = useLingui();
	const [pickerOpen, setPickerOpen] = React.useState(false);
	const [picked, setPicked] = React.useState<PickedContentEntry | null>(null);
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });

	const pickedTitle =
		picked && value && picked.collection === value.collection && picked.id === value.id
			? picked.title
			: undefined;
	const {
		data: storedEntry,
		isError,
		isPending,
	} = useQuery({
		queryKey: ["landing-page-setting", value?.collection, value?.id],
		queryFn: () => (value ? fetchContent(value.collection, value.id) : null),
		enabled: !!value && pickedTitle === undefined,
		retry: false,
	});

	const collection = value ? manifest?.collections[value.collection] : undefined;
	const title =
		pickedTitle ?? (storedEntry ? getEntryTitle(storedEntry, collection?.titleField) : undefined);

	const handleConfirm = ([row]: PickedContentEntry[]) => {
		if (!row) return;
		setPicked(row);
		onChange({ collection: row.collection, id: row.id });
	};

	return (
		<SettingsSection title={t`Landing page`}>
			<SettingRow>
				<div className="grid gap-4 @2xl:grid-cols-2 @2xl:items-center">
					<div className="grid gap-1">
						<div className="text-base font-medium">{t`Home page entry`}</div>
						<p className="text-sm text-kumo-subtle">
							{t`Landing page, at the top of the sidebar and the dashboard, opens this entry in the language being edited.`}
						</p>
					</div>
					<div className="flex min-w-0 flex-wrap items-center gap-3 @2xl:justify-end">
						{!value ? (
							<span className="text-sm text-kumo-subtle">{t`Not set`}</span>
						) : isError && pickedTitle === undefined ? (
							<span className="flex items-start gap-2 text-sm text-kumo-subtle" role="status">
								<WarningCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
								{t`The chosen entry no longer exists. Choose another one.`}
							</span>
						) : (
							<span className="flex min-w-0 items-center gap-2 text-sm">
								<House className="size-4 shrink-0 text-kumo-subtle" aria-hidden="true" />
								<span className="truncate font-medium">
									{title ?? (isPending ? t`Loading...` : value.id)}
								</span>
								<span className="shrink-0 text-kumo-subtle">
									{collection?.label ?? value.collection}
								</span>
							</span>
						)}
						{canChange && (
							<div className="flex flex-wrap gap-3">
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => setPickerOpen(true)}
								>
									{value ? t`Change entry` : t`Choose entry`}
								</Button>
								{value && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										icon={<X />}
										onClick={() => onChange(null)}
									>
										{t`Remove`}
									</Button>
								)}
							</div>
						)}
					</div>
				</div>
			</SettingRow>
			<ContentPickerModal
				open={pickerOpen}
				onOpenChange={setPickerOpen}
				onConfirm={handleConfirm}
				title={t`Choose the landing page`}
			/>
		</SettingsSection>
	);
}
