/**
 * Crops an image for one use: the crop and focus point are saved on the
 * field's value, and the image in the library is left as it is.
 */

import { Button, LayerDialog } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import type { CropPreset } from "../lib/api/crop-presets.js";
import {
	cropToPercentRect,
	percentRectToCrop,
	readImageCrop,
	visibleWindow,
	windowImageStyle,
	type ImageCrop,
} from "../lib/image-crop.js";
import { normalizeMediaFocalPoint, type MediaFocalPoint } from "../lib/media-utils.js";
import { FocalPointEditor } from "./FocalPointEditor.js";
import { MediaImageCropper, type MediaCropSelection } from "./MediaImageCropper.js";

export interface ImageCropResult {
	crop: ImageCrop | null;
	focalPoint: MediaFocalPoint | null;
}

export interface ImageCropDialogProps {
	open: boolean;
	src: string;
	alt: string;
	/** The original image's size, when the value knows it. */
	sourceSize?: { width: number; height: number };
	crop: unknown;
	focalX?: number;
	focalY?: number;
	presets: CropPreset[];
	onClose: () => void;
	onSave: (result: ImageCropResult) => void;
}

type Mode = "crop" | "focus";

const FREEFORM = "freeform";

function toSelection(crop: ImageCrop | null): MediaCropSelection {
	return { unit: "%", ...cropToPercentRect(crop) };
}

export function ImageCropDialog({
	open,
	src,
	alt,
	sourceSize: knownSourceSize,
	crop: storedCrop,
	focalX,
	focalY,
	presets,
	onClose,
	onSave,
}: ImageCropDialogProps) {
	const { t } = useLingui();
	const descriptionId = React.useId();
	const [mode, setMode] = React.useState<Mode>("crop");
	const [shape, setShape] = React.useState(FREEFORM);
	const [selection, setSelection] = React.useState<MediaCropSelection | undefined>();
	const [focal, setFocal] = React.useState<MediaFocalPoint | null>(null);
	const [sourceSize, setSourceSize] = React.useState(knownSourceSize ?? null);

	React.useEffect(() => {
		if (!open) return;
		setMode("crop");
		setShape(FREEFORM);
		setSelection(toSelection(readImageCrop(storedCrop)));
		setFocal(normalizeMediaFocalPoint({ focalX, focalY }));
		setSourceSize(knownSourceSize ?? null);
		// Only reset when the dialog opens.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	const crop = selection ? percentRectToCrop(selection) : null;
	const activePreset = presets.find((preset) => preset.id === shape);
	const aspect = activePreset ? activePreset.ratioWidth / activePreset.ratioHeight : undefined;
	const selectShape = (next: string) => {
		setShape(next);
		// A fixed shape starts from a centered frame of that shape.
		setSelection(next === FREEFORM ? selection : undefined);
	};

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) onClose();
			}}
		>
			<LayerDialog.Content size="lg">
				<LayerDialog.Title>{t`Crop for this use`}</LayerDialog.Title>
				<LayerDialog.Description>
					<span id={descriptionId}>
						{t`Choose the part of the image this field shows, and the point to keep in view when a layout trims it further. The image in the media library doesn't change.`}
					</span>
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid min-h-0 gap-4">
						<div
							role="group"
							aria-label={t`Edit`}
							className="flex flex-wrap gap-2"
							data-testid="image-crop-modes"
						>
							<Button
								type="button"
								size="sm"
								variant={mode === "crop" ? "primary" : "secondary"}
								aria-pressed={mode === "crop"}
								onClick={() => setMode("crop")}
							>
								{t`Crop`}
							</Button>
							<Button
								type="button"
								size="sm"
								variant={mode === "focus" ? "primary" : "secondary"}
								aria-pressed={mode === "focus"}
								onClick={() => setMode("focus")}
							>
								{t`Focus point`}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="ms-auto"
								onClick={() => {
									setShape(FREEFORM);
									setSelection(toSelection(null));
									setFocal(null);
								}}
							>
								{t`Reset`}
							</Button>
						</div>

						{mode === "crop" ? (
							<div className="grid gap-3">
								<div role="radiogroup" aria-label={t`Crop shape`} className="flex flex-wrap gap-2">
									{[
										{ id: FREEFORM, label: t`Freeform`, ratio: "" },
										...presets.map((preset) => ({
											id: preset.id,
											label: preset.label,
											ratio: `${preset.ratioWidth}:${preset.ratioHeight}`,
										})),
									].map((option) => (
										<Button
											key={option.id}
											type="button"
											size="sm"
											variant={shape === option.id ? "primary" : "secondary"}
											role="radio"
											aria-checked={shape === option.id}
											onClick={() => selectShape(option.id)}
										>
											{option.ratio ? (
												<>
													{option.label} <bdi dir="ltr">{option.ratio}</bdi>
												</>
											) : (
												option.label
											)}
										</Button>
									))}
								</div>
								<MediaImageCropper
									key={shape}
									src={src}
									sourceSize={sourceSize ?? undefined}
									crop={selection}
									aspect={aspect}
									onCropChange={setSelection}
									onCropComplete={() => {}}
									onSourceReady={(size) => setSourceSize(size)}
									onSourceError={() => {}}
								/>
							</div>
						) : (
							<FocalPointEditor
								src={src}
								alt={alt}
								sourceSize={sourceSize ?? undefined}
								editing
								disabled={false}
								point={focal}
								descriptionId={descriptionId}
								onChange={setFocal}
							/>
						)}

						{presets.length > 0 && sourceSize && (
							<div className="grid gap-2">
								<h3 className="text-sm font-medium">{t`How each layout shows it`}</h3>
								<div
									className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3 md:grid-cols-4"
									data-testid="image-crop-previews"
								>
									{presets.map((preset) => {
										const shown = visibleWindow(
											crop,
											focal,
											sourceSize,
											preset.ratioWidth / preset.ratioHeight,
										);
										return (
											<figure key={preset.id} className="grid min-w-0 gap-1">
												<div
													className="emdash-media-transparency-grid relative w-full overflow-hidden rounded-lg ring ring-kumo-line"
													style={{ aspectRatio: `${preset.ratioWidth} / ${preset.ratioHeight}` }}
												>
													<img
														src={src}
														alt=""
														data-testid={`image-crop-preview-${preset.id}`}
														style={windowImageStyle(shown)}
													/>
												</div>
												<figcaption className="truncate text-center text-sm text-kumo-subtle">
													{preset.label}{" "}
													<bdi dir="ltr">{`${preset.ratioWidth}:${preset.ratioHeight}`}</bdi>
												</figcaption>
											</figure>
										);
									})}
								</div>
							</div>
						)}
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action onClick={() => onSave({ crop, focalPoint: focal })}>
						{t`Apply`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
