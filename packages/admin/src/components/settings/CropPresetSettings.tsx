/**
 * Crop shapes: the aspect ratios editors crop an image to for one use, such
 * as a 16:9 hero or a 1:1 card.
 */

import { Banner, Button, Input, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	CROP_PRESETS_QUERY_KEY,
	fetchCropPresets,
	saveCropPresets,
	type CropPreset,
	type CropPresetInput,
} from "../../lib/api/crop-presets.js";
import { SaveButton } from "../SaveButton.js";
import { SettingRow, SettingsFrame, SettingsSection } from "./SettingsLayout.js";

interface PresetDraft {
	key: number;
	id?: string;
	label: string;
	ratioWidth: string;
	ratioHeight: string;
}

let nextPresetKey = 0;

function toDrafts(presets: CropPreset[]): PresetDraft[] {
	return presets.map((preset) => ({
		key: nextPresetKey++,
		id: preset.id,
		label: preset.label,
		ratioWidth: String(preset.ratioWidth),
		ratioHeight: String(preset.ratioHeight),
	}));
}

function toInput(drafts: PresetDraft[]): CropPresetInput[] {
	return drafts
		.filter((draft) => draft.label.trim() || draft.ratioWidth.trim() || draft.ratioHeight.trim())
		.map((draft) => ({
			...(draft.id ? { id: draft.id } : {}),
			label: draft.label.trim(),
			ratioWidth: Number(draft.ratioWidth),
			ratioHeight: Number(draft.ratioHeight),
		}));
}

function isWholeRatio(value: string): boolean {
	const number = Number(value);
	return Number.isInteger(number) && number >= 1 && number <= 100;
}

export function CropPresetSettings() {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const { data, isLoading, error } = useQuery({
		queryKey: CROP_PRESETS_QUERY_KEY,
		queryFn: fetchCropPresets,
	});
	const [drafts, setDrafts] = React.useState<PresetDraft[] | null>(null);
	const [saved, setSaved] = React.useState("");

	React.useEffect(() => {
		if (!data) return;
		const next = toDrafts(data);
		setDrafts(next);
		setSaved(JSON.stringify(toInput(next)));
	}, [data]);

	const saveMutation = useMutation({
		mutationFn: saveCropPresets,
		onSuccess: (result) => {
			queryClient.setQueryData(CROP_PRESETS_QUERY_KEY, result);
			toastManager.add({ title: t`Crop shapes saved`, variant: "success", timeout: 3000 });
		},
		onError: (mutationError) => {
			toastManager.add({
				title: t`Failed to save crop shapes`,
				description: mutationError instanceof Error ? mutationError.message : t`An error occurred`,
				variant: "error",
				timeout: 5000,
			});
		},
	});

	const title = t`Crop shapes`;
	const description = t`The shapes editors crop an image to for one use, such as a wide hero or a square card. A crop changes only that use; the image in the library stays as it is.`;

	if (isLoading || (!drafts && !error)) {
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

	if (!drafts) {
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

	const input = toInput(drafts);
	const isDirty = JSON.stringify(input) !== saved;
	const invalid = drafts.some(
		(draft) =>
			(draft.label.trim() || draft.ratioWidth.trim() || draft.ratioHeight.trim()) &&
			(!draft.label.trim() || !isWholeRatio(draft.ratioWidth) || !isWholeRatio(draft.ratioHeight)),
	);
	const update = (key: number, changes: Partial<PresetDraft>) =>
		setDrafts(drafts.map((draft) => (draft.key === key ? { ...draft, ...changes } : draft)));
	const move = (index: number, offset: number) => {
		const next = [...drafts];
		const [item] = next.splice(index, 1);
		next.splice(index + offset, 0, item!);
		setDrafts(next);
	};

	const handleSubmit = (event: React.FormEvent) => {
		event.preventDefault();
		if (invalid) return;
		saveMutation.mutate(input);
	};

	return (
		<SettingsFrame
			title={title}
			description={description}
			actions={
				<SaveButton
					type="submit"
					form="crop-presets-form"
					isDirty={isDirty && !invalid}
					isSaving={saveMutation.isPending}
				/>
			}
		>
			<form id="crop-presets-form" onSubmit={handleSubmit} className="grid gap-8">
				<SettingsSection
					title={t`Shapes`}
					description={t`Give each shape a name editors recognize and its width-to-height ratio, such as 16 and 9. An image field can offer only some of them.`}
				>
					{drafts.length === 0 ? (
						<SettingRow>
							<p className="text-sm text-kumo-subtle">
								{t`No crop shapes yet. Editors can still crop freely.`}
							</p>
						</SettingRow>
					) : (
						drafts.map((draft, index) => {
							const name = draft.label.trim() || t`this shape`;
							return (
								<SettingRow key={draft.key} className="flex flex-wrap items-end gap-3">
									<div className="min-w-48 flex-1">
										<Input
											label={t`Name`}
											placeholder={t`Hero`}
											value={draft.label}
											maxLength={60}
											onChange={(event) => update(draft.key, { label: event.target.value })}
										/>
									</div>
									<div className="w-24 shrink-0">
										<Input
											className="w-full"
											label={t`Width`}
											type="number"
											min={1}
											max={100}
											step={1}
											value={draft.ratioWidth}
											onChange={(event) => update(draft.key, { ratioWidth: event.target.value })}
										/>
									</div>
									<div className="w-24 shrink-0">
										<Input
											className="w-full"
											label={t`Height`}
											type="number"
											min={1}
											max={100}
											step={1}
											value={draft.ratioHeight}
											onChange={(event) => update(draft.key, { ratioHeight: event.target.value })}
										/>
									</div>
									<div className="flex shrink-0 gap-1">
										<Button
											variant="ghost"
											shape="square"
											aria-label={t`Move ${name} up`}
											disabled={index === 0}
											onClick={() => move(index, -1)}
										>
											<ArrowUp className="h-4 w-4" aria-hidden="true" />
										</Button>
										<Button
											variant="ghost"
											shape="square"
											aria-label={t`Move ${name} down`}
											disabled={index === drafts.length - 1}
											onClick={() => move(index, 1)}
										>
											<ArrowDown className="h-4 w-4" aria-hidden="true" />
										</Button>
										<Button
											variant="ghost"
											shape="square"
											aria-label={t`Remove ${name}`}
											onClick={() => setDrafts(drafts.filter((entry) => entry.key !== draft.key))}
										>
											<Trash className="h-4 w-4 text-kumo-danger" aria-hidden="true" />
										</Button>
									</div>
								</SettingRow>
							);
						})
					)}
					<SettingRow>
						<Button
							variant="secondary"
							icon={<Plus aria-hidden="true" />}
							onClick={() =>
								setDrafts([
									...drafts,
									{ key: nextPresetKey++, label: "", ratioWidth: "", ratioHeight: "" },
								])
							}
						>
							{t`Add a shape`}
						</Button>
					</SettingRow>
					{invalid && (
						<SettingRow>
							<p className="text-sm text-kumo-danger" role="alert">
								{t`Each shape needs a name, and a width and height between 1 and 100.`}
							</p>
						</SettingRow>
					)}
				</SettingsSection>
			</form>
		</SettingsFrame>
	);
}

export default CropPresetSettings;
