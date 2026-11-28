/**
 * Upload rules: the file types this site accepts and a size limit per type.
 */

import {
	Banner,
	Button,
	Input,
	InputArea,
	Loader,
	Switch,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	fetchUploadSettings,
	updateUploadSettings,
	type UploadPolicy,
	type UploadSettings as UploadSettingsData,
} from "../../lib/api/upload-settings.js";
import { SaveButton } from "../SaveButton.js";
import { SettingRow, SettingsFrame, SettingsSection } from "./SettingsLayout.js";

const UPLOAD_SETTINGS_QUERY_KEY = ["settings", "uploads"] as const;
const BYTES_PER_MB = 1024 * 1024;
const TYPE_SEPARATOR = /[\s,]+/;

interface SizeLimitDraft {
	key: number;
	type: string;
	megabytes: string;
}

interface Draft {
	useDefaultTypes: boolean;
	allowedTypes: string;
	sizeLimits: SizeLimitDraft[];
}

let nextLimitKey = 0;

function formatMegabytes(bytes: number): string {
	return String(Math.round((bytes / BYTES_PER_MB) * 100) / 100);
}

function toDraft(data: UploadSettingsData): Draft {
	return {
		useDefaultTypes: data.policy.allowedTypes === null,
		allowedTypes: (data.policy.allowedTypes ?? data.defaultAllowedTypes).join("\n"),
		sizeLimits: data.policy.sizeLimits.map((limit) => ({
			key: nextLimitKey++,
			type: limit.type,
			megabytes: formatMegabytes(limit.maxBytes),
		})),
	};
}

function toPolicy(draft: Draft): UploadPolicy {
	const allowedTypes = draft.allowedTypes
		.split(TYPE_SEPARATOR)
		.map((entry) => entry.trim().toLowerCase())
		.filter(Boolean);
	return {
		allowedTypes: draft.useDefaultTypes ? null : allowedTypes,
		sizeLimits: draft.sizeLimits
			.filter((limit) => limit.type.trim() || limit.megabytes.trim())
			.map((limit) => ({
				type: limit.type.trim().toLowerCase(),
				maxBytes: Math.round(Number(limit.megabytes) * BYTES_PER_MB),
			})),
	};
}

export function UploadSettings() {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();

	const { data, isLoading, error } = useQuery({
		queryKey: UPLOAD_SETTINGS_QUERY_KEY,
		queryFn: fetchUploadSettings,
	});

	const [draft, setDraft] = React.useState<Draft | null>(null);
	const [saved, setSaved] = React.useState<string>("");

	React.useEffect(() => {
		if (!data) return;
		setDraft(toDraft(data));
		setSaved(JSON.stringify(toPolicy(toDraft(data))));
	}, [data]);

	const saveMutation = useMutation({
		mutationFn: updateUploadSettings,
		onSuccess: (result) => {
			queryClient.setQueryData(UPLOAD_SETTINGS_QUERY_KEY, result);
			toastManager.add({ title: t`Upload rules saved`, variant: "success", timeout: 3000 });
		},
		onError: (mutationError) => {
			toastManager.add({
				title: t`Failed to save upload rules`,
				description: mutationError instanceof Error ? mutationError.message : t`An error occurred`,
				variant: "error",
				timeout: 5000,
			});
		},
	});

	const title = t`Upload rules`;
	const description = t`Choose which file types people can upload to this site, and how large each type can be.`;

	if (isLoading || (!draft && !error)) {
		return (
			<SettingsFrame title={title} description={description}>
				<div
					className="flex items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-4 py-4 text-sm text-kumo-subtle"
					role="status"
				>
					<Loader size="sm" />
					<span>{t`Loading settings...`}</span>
				</div>
			</SettingsFrame>
		);
	}

	if (!draft || !data) {
		return (
			<SettingsFrame title={title} description={description}>
				<Banner
					variant="error"
					title={t`An error occurred`}
					description={error instanceof Error ? error.message : t`An error occurred`}
					role="alert"
				/>
			</SettingsFrame>
		);
	}

	const isDirty = JSON.stringify(toPolicy(draft)) !== saved;
	const deploymentLimit = formatMegabytes(data.maxUploadSize);
	const update = (changes: Partial<Draft>) => setDraft({ ...draft, ...changes });
	const updateLimit = (key: number, changes: Partial<SizeLimitDraft>) =>
		update({
			sizeLimits: draft.sizeLimits.map((limit) =>
				limit.key === key ? { ...limit, ...changes } : limit,
			),
		});

	const handleSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		saveMutation.mutate(toPolicy(draft));
	};

	return (
		<SettingsFrame
			title={title}
			description={description}
			actions={
				<SaveButton
					type="submit"
					form="upload-settings-form"
					isDirty={isDirty}
					isSaving={saveMutation.isPending}
				/>
			}
		>
			<form id="upload-settings-form" onSubmit={handleSubmit} className="grid gap-8">
				<SettingsSection
					title={t`Allowed file types`}
					description={t`A field that lists its own file types can accept only the types that are also allowed here.`}
				>
					<SettingRow>
						<Switch
							label={t`Use the default file types`}
							checked={draft.useDefaultTypes}
							onCheckedChange={(checked) => update({ useDefaultTypes: checked })}
						/>
					</SettingRow>
					<SettingRow>
						<InputArea
							dir="ltr"
							label={t`File types`}
							description={t`One MIME type per line, such as image/png. End a line with a slash, such as video/, to allow every type in that group.`}
							value={draft.allowedTypes}
							rows={8}
							disabled={draft.useDefaultTypes}
							onChange={(event) => update({ allowedTypes: event.target.value })}
						/>
					</SettingRow>
				</SettingsSection>

				<SettingsSection
					title={t`Size limits`}
					description={t`Uploads of a type without a limit here can be up to ${deploymentLimit} MB, the largest upload this deployment accepts. A limit for an exact type wins over one for its group.`}
				>
					{draft.sizeLimits.length === 0 ? (
						<SettingRow>
							<p className="text-sm text-kumo-subtle">{t`No size limits yet.`}</p>
						</SettingRow>
					) : (
						draft.sizeLimits.map((limit) => {
							const typeLabel = limit.type.trim() || t`this type`;
							return (
								<SettingRow key={limit.key} className="flex flex-wrap items-end gap-3">
									<div className="min-w-48 flex-1">
										<Input
											dir="ltr"
											label={t`File type`}
											placeholder="image/"
											value={limit.type}
											onChange={(event) => updateLimit(limit.key, { type: event.target.value })}
										/>
									</div>
									<div className="w-40 shrink-0">
										<Input
											className="w-full"
											label={t`Maximum size (MB)`}
											type="number"
											min={0.01}
											step="any"
											value={limit.megabytes}
											onChange={(event) =>
												updateLimit(limit.key, { megabytes: event.target.value })
											}
										/>
									</div>
									<Button
										variant="ghost"
										shape="square"
										aria-label={t`Remove the size limit for ${typeLabel}`}
										onClick={() =>
											update({
												sizeLimits: draft.sizeLimits.filter((entry) => entry.key !== limit.key),
											})
										}
									>
										<Trash className="h-4 w-4 text-kumo-danger" aria-hidden="true" />
									</Button>
								</SettingRow>
							);
						})
					)}
					<SettingRow>
						<Button
							variant="secondary"
							icon={<Plus aria-hidden="true" />}
							onClick={() =>
								update({
									sizeLimits: [
										...draft.sizeLimits,
										{ key: nextLimitKey++, type: "", megabytes: "" },
									],
								})
							}
						>
							{t`Add a size limit`}
						</Button>
					</SettingRow>
				</SettingsSection>

				<SettingsSection title={t`Checks on every upload`}>
					<SettingRow>
						<ul className="grid list-disc gap-2 ps-5 text-sm leading-5 text-kumo-subtle">
							<li>{t`A file must contain what its type says. A web page or a program renamed as an image or a document is refused.`}</li>
							<li>{t`SVG images are cleaned when they are uploaded: scripts, event handlers, embedded web content and links to other sites are removed.`}</li>
						</ul>
					</SettingRow>
				</SettingsSection>

				<div className="flex justify-end">
					<SaveButton
						type="submit"
						isDirty={isDirty}
						isSaving={saveMutation.isPending}
						announce={false}
					/>
				</div>
			</form>
		</SettingsFrame>
	);
}

export default UploadSettings;
