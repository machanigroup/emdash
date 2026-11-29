import { Button, Checkbox, Dialog, Input, Loader } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	ArrowClockwise,
	CheckCircle,
	File,
	FileAudio,
	FileImage,
	FilePdf,
	FileText,
	FileVideo,
	UploadSimple,
	WarningCircle,
	X,
} from "@phosphor-icons/react";
import * as React from "react";

import { createUploadPreviewUrl, formatFileSize } from "../lib/media-utils.js";
import {
	useMediaUploadQueue,
	type MediaUploadJob,
	type MediaUploadJobStatus,
} from "./media/useMediaUploadQueue.js";

export const LOCAL_MEDIA_UPLOAD_ACCEPT =
	"image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/jxl,.jxl,video/*,audio/*,application/pdf";

/** What the dialog needs to ask for an uploaded image's alt text. */
export interface UploadedMediaSummary {
	id: string;
	mimeType: string;
	alt?: string | null;
	decorative?: boolean;
}

export interface UploadAltInput {
	alt?: string;
	decorative?: boolean;
}

interface AltDraft {
	alt: string;
	decorative: boolean;
}

export interface MediaUploadDialogProps {
	open: boolean;
	providerName: string;
	accept?: string;
	enqueueRequest: { id: number; files: readonly File[] } | null;
	onEnqueueRequestConsumed: (id: number) => void;
	onOpenChange: (open: boolean) => void;
	onCloseComplete: () => void;
	onQueueIdle?: () => void;
	upload: (file: File, options: { signal: AbortSignal }) => Promise<UploadedMediaSummary | void>;
	/**
	 * Saves alt text for an uploaded image. When given, every uploaded image
	 * needs alt text, or to be marked decorative, before the dialog closes.
	 */
	saveAlt?: (id: string, input: UploadAltInput) => Promise<void>;
	concurrency?: number;
}

type UploadResult = UploadedMediaSummary | void;

function uploadedImage(row: MediaUploadJob<UploadResult>): UploadedMediaSummary | null {
	if (row.status !== "complete" || !row.result) return null;
	return row.result.mimeType.startsWith("image/") ? row.result : null;
}

function savedDraft(image: UploadedMediaSummary): AltDraft {
	return { alt: image.alt ?? "", decorative: image.decorative === true };
}

function hasAltText(draft: AltDraft): boolean {
	return draft.decorative || draft.alt.trim() !== "";
}

function UploadAltFields({
	fileName,
	draft,
	missing,
	disabled,
	onChange,
}: {
	fileName: string;
	draft: AltDraft;
	missing: boolean;
	disabled: boolean;
	onChange: (draft: AltDraft) => void;
}) {
	const { t } = useLingui();
	return (
		<div className="col-span-full flex flex-col gap-2 pt-1">
			<Input
				size="sm"
				className="w-full"
				aria-label={t`Alt text for ${fileName}`}
				placeholder={t`Describe this image for people who can't see it`}
				value={draft.decorative ? "" : draft.alt}
				disabled={disabled || draft.decorative}
				variant={missing ? "error" : "default"}
				onChange={(event) => onChange({ ...draft, alt: event.target.value })}
			/>
			<Checkbox
				checked={draft.decorative}
				disabled={disabled}
				onCheckedChange={(checked) => onChange({ ...draft, decorative: checked === true })}
				label={t`Image is decorative`}
				aria-label={t`${fileName} is decorative`}
			/>
		</div>
	);
}

function FileKindIcon({ file }: { file: File }) {
	const className = "h-5 w-5";
	if (file.type.startsWith("image/")) return <FileImage className={className} aria-hidden="true" />;
	if (file.type.startsWith("video/")) return <FileVideo className={className} aria-hidden="true" />;
	if (file.type.startsWith("audio/")) return <FileAudio className={className} aria-hidden="true" />;
	if (file.type === "application/pdf") return <FilePdf className={className} aria-hidden="true" />;
	if (file.type.startsWith("text/") || file.type.includes("document")) {
		return <FileText className={className} aria-hidden="true" />;
	}
	return <File className={className} aria-hidden="true" />;
}

function UploadStatusLabel({ status }: { status: MediaUploadJobStatus }) {
	const { t } = useLingui();
	if (status === "uploading") {
		return (
			<>
				<Loader size="sm" />
				{t`Uploading`}
			</>
		);
	}
	if (status === "complete") {
		return (
			<>
				<CheckCircle className="h-4 w-4 text-kumo-success" weight="fill" aria-hidden="true" />
				{t`Complete`}
			</>
		);
	}
	if (status === "failed") {
		return (
			<>
				<WarningCircle className="h-4 w-4 text-kumo-danger" weight="fill" aria-hidden="true" />
				{t`Upload failed`}
			</>
		);
	}
	return <>{t`Queued`}</>;
}

function UploadFileRow({
	row,
	onCancel,
	onRetry,
	onRemove,
	children,
}: {
	row: MediaUploadJob<UploadResult>;
	onCancel: () => void;
	onRetry: () => void;
	onRemove: () => void;
	children?: React.ReactNode;
}) {
	const { t } = useLingui();
	const isBusy = row.status === "queued" || row.status === "uploading";

	return (
		<li className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg bg-kumo-base px-3 py-2.5 ring ring-kumo-line">
			<div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-kumo-tint text-kumo-subtle">
				{row.previewUrl ? (
					<img
						src={row.previewUrl}
						alt=""
						loading="lazy"
						className="emdash-media-transparency-grid h-full w-full object-cover"
					/>
				) : (
					<FileKindIcon file={row.file} />
				)}
			</div>
			<div className="min-w-0">
				<p className="line-clamp-2 text-sm font-medium leading-5" title={row.file.name}>
					{row.file.name}
				</p>
				<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-kumo-subtle">
					<span className="inline-flex items-center gap-1.5">
						<UploadStatusLabel status={row.status} />
					</span>
					<span aria-hidden="true">·</span>
					<span className="tabular-nums">{formatFileSize(row.file.size)}</span>
				</div>
				{row.status === "failed" && row.error && (
					<p className="mt-0.5 text-sm wrap-break-word text-kumo-danger">{row.error}</p>
				)}
			</div>
			<div className="flex items-center gap-1">
				{row.status === "failed" && (
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						onClick={onRetry}
						aria-label={t`Retry ${row.file.name}`}
						icon={<ArrowClockwise aria-hidden="true" />}
					/>
				)}
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					onClick={isBusy ? onCancel : onRemove}
					aria-label={
						isBusy
							? t`Cancel ${row.file.name}`
							: row.status === "complete"
								? t`Dismiss completed ${row.file.name}`
								: t`Remove ${row.file.name}`
					}
					icon={<X aria-hidden="true" />}
				/>
			</div>
			{children}
		</li>
	);
}

export function MediaUploadDialog({
	open,
	providerName,
	accept,
	enqueueRequest,
	onEnqueueRequestConsumed,
	onOpenChange,
	onCloseComplete,
	onQueueIdle,
	upload,
	saveAlt,
	concurrency,
}: MediaUploadDialogProps) {
	const { t } = useLingui();
	const lastRequestIdRef = React.useRef<number | null>(null);
	const inputRef = React.useRef<HTMLInputElement>(null);
	const {
		jobs: rows,
		overflowCount,
		hasUnfinished,
		completedCount,
		failedCount,
		addFiles,
		remove: removeRow,
		retry: retryRow,
		retryFailed,
		cancelUnfinished: cancelRemaining,
		clearCompleted,
		reset,
	} = useMediaUploadQueue<UploadResult>({
		upload,
		concurrency,
		createPreviewUrl: createUploadPreviewUrl,
		onQueueIdle,
	});

	React.useEffect(() => {
		if (!open || !enqueueRequest || enqueueRequest.id === lastRequestIdRef.current) return;
		lastRequestIdRef.current = enqueueRequest.id;
		addFiles(enqueueRequest.files);
		onEnqueueRequestConsumed(enqueueRequest.id);
	}, [addFiles, enqueueRequest, onEnqueueRequestConsumed, open]);

	const [altDrafts, setAltDrafts] = React.useState<Record<number, AltDraft>>({});
	const [showMissingAlt, setShowMissingAlt] = React.useState(false);
	const [savingAlt, setSavingAlt] = React.useState(false);
	const [altSaveError, setAltSaveError] = React.useState<string | null>(null);
	const altRows = saveAlt
		? rows.flatMap((row) => {
				const image = uploadedImage(row);
				return image ? [{ row, image, draft: altDrafts[row.id] ?? savedDraft(image) }] : [];
			})
		: [];
	const missingAltCount = altRows.filter(({ draft }) => !hasAltText(draft)).length;

	const finish = async () => {
		if (hasUnfinished || savingAlt) return;
		if (missingAltCount > 0) {
			setShowMissingAlt(true);
			return;
		}
		const changed = altRows.filter(({ image, draft }) => {
			const saved = savedDraft(image);
			return (
				saved.decorative !== draft.decorative || (!draft.decorative && saved.alt !== draft.alt)
			);
		});
		if (saveAlt && changed.length > 0) {
			setSavingAlt(true);
			setAltSaveError(null);
			try {
				await Promise.all(
					changed.map(({ image, draft }) =>
						saveAlt(image.id, draft.decorative ? { decorative: true } : { alt: draft.alt.trim() }),
					),
				);
			} catch (error) {
				setAltSaveError(error instanceof Error ? error.message : t`Alt text could not be saved`);
				return;
			} finally {
				setSavingAlt(false);
			}
		}
		onOpenChange(false);
	};

	const liveMessage = hasUnfinished
		? t`${completedCount} of ${rows.length} uploads complete`
		: failedCount > 0
			? plural(failedCount, { one: "# upload failed", other: "# uploads failed" })
			: rows.length > 0
				? t`All uploads finished`
				: "";

	return (
		<Dialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen && hasUnfinished) return;
				if (!nextOpen && altRows.length > 0) {
					void finish();
					return;
				}
				onOpenChange(nextOpen);
			}}
			onOpenChangeComplete={(nextOpen) => {
				if (nextOpen) return;
				reset();
				setAltDrafts({});
				setShowMissingAlt(false);
				setAltSaveError(null);
				onCloseComplete();
			}}
			disablePointerDismissal={hasUnfinished || altRows.length > 0}
		>
			<Dialog
				size="lg"
				className="flex flex-col overflow-hidden p-0"
				style={{ width: "min(94vw, 42rem)", maxHeight: "min(88dvh, 46rem)" }}
			>
				<div className="flex shrink-0 items-start justify-between gap-4 border-b border-kumo-line px-6 py-5">
					<div className="min-w-0">
						<Dialog.Title className="text-lg font-semibold leading-tight">
							{t`Upload to ${providerName}`}
						</Dialog.Title>
						<Dialog.Description className="mt-1 text-sm leading-5 text-kumo-subtle">
							{t`Files upload as soon as you add them.`}
						</Dialog.Description>
					</div>
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						disabled={hasUnfinished || savingAlt}
						onClick={() => void finish()}
						aria-label={t`Close`}
						icon={<X aria-hidden="true" />}
					/>
				</div>

				<div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-5">
					<div
						className="flex min-h-64 flex-col items-center justify-center gap-4 rounded-xl border-[3px] border-dashed border-kumo-subtle/60 bg-kumo-base px-6 py-10 text-center sm:min-h-72"
						onDragOver={(event) => event.preventDefault()}
						onDrop={(event) => {
							event.preventDefault();
							event.stopPropagation();
							addFiles([...event.dataTransfer.files]);
						}}
					>
						<div className="flex size-14 items-center justify-center rounded-full text-kumo-subtle ring ring-kumo-line">
							<UploadSimple className="h-7 w-7" weight="regular" aria-hidden="true" />
						</div>
						<div className="space-y-1">
							<p className="text-lg font-semibold leading-6">{t`Drag and drop files here`}</p>
							<p className="text-sm leading-5 text-kumo-subtle">
								{t`Or browse files from your computer`}
							</p>
						</div>
						<Button
							variant="outline"
							size="base"
							className="text-sm"
							onClick={() => inputRef.current?.click()}
							icon={<UploadSimple aria-hidden="true" />}
						>
							{t`Browse files`}
						</Button>
						<input
							ref={inputRef}
							type="file"
							multiple
							accept={accept}
							className="sr-only"
							tabIndex={-1}
							aria-label={t`Browse files to upload`}
							onChange={(event) => {
								addFiles([...(event.currentTarget.files ?? [])]);
								event.currentTarget.value = "";
							}}
						/>
					</div>

					{overflowCount > 0 && (
						<p role="alert" className="text-sm text-kumo-danger">
							{plural(overflowCount, {
								one: "# file was not added because the upload list is full.",
								other: "# files were not added because the upload list is full.",
							})}
						</p>
					)}

					{rows.length > 0 && (
						<ul className="space-y-2">
							{rows.map((row) => {
								const altRow = altRows.find((entry) => entry.row.id === row.id);
								return (
									<UploadFileRow
										key={row.id}
										row={row}
										onCancel={() => removeRow(row.id)}
										onRetry={() => retryRow(row.id)}
										onRemove={() => removeRow(row.id)}
									>
										{altRow && (
											<UploadAltFields
												fileName={row.file.name}
												draft={altRow.draft}
												missing={showMissingAlt && !hasAltText(altRow.draft)}
												disabled={savingAlt}
												onChange={(draft) =>
													setAltDrafts((current) => ({ ...current, [row.id]: draft }))
												}
											/>
										)}
									</UploadFileRow>
								);
							})}
						</ul>
					)}
				</div>

				{((showMissingAlt && missingAltCount > 0) || altSaveError) && (
					<p role="alert" className="shrink-0 px-6 pt-3 text-sm text-kumo-danger">
						{altSaveError ??
							plural(missingAltCount, {
								one: "Add alt text to # image, or mark it decorative.",
								other: "Add alt text to # images, or mark them decorative.",
							})}
					</p>
				)}

				<div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-kumo-line px-6 py-4">
					<p className="text-sm text-kumo-subtle tabular-nums" aria-hidden="true">
						{rows.length > 0 ? t`${completedCount} of ${rows.length} complete` : t`No files added`}
					</p>
					<div className="flex flex-wrap items-center justify-end gap-2">
						{completedCount > 0 && (
							<Button variant="ghost" size="sm" onClick={clearCompleted}>
								{t`Clear completed`}
							</Button>
						)}
						{failedCount > 0 && (
							<Button
								variant="outline"
								size="sm"
								onClick={retryFailed}
								icon={<ArrowClockwise aria-hidden="true" />}
							>
								{t`Retry failed`}
							</Button>
						)}
						{hasUnfinished ? (
							<Button variant="outline" size="sm" onClick={cancelRemaining}>
								{t`Cancel remaining`}
							</Button>
						) : (
							<Button
								variant="primary"
								size="sm"
								disabled={savingAlt}
								icon={savingAlt ? <Loader size="sm" /> : undefined}
								onClick={() => void finish()}
							>
								{t`Done`}
							</Button>
						)}
					</div>
				</div>

				<span className="sr-only" role="status" aria-live="polite">
					{liveMessage}
				</span>
			</Dialog>
		</Dialog.Root>
	);
}
