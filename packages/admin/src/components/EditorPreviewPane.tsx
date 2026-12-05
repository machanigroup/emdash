import { Button, LinkButton, Loader } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import {
	ArrowClockwise,
	ArrowSquareOut,
	Browser,
	DesktopTower,
	DeviceMobile,
	X,
} from "@phosphor-icons/react";
import * as React from "react";

import {
	type PreviewEntry,
	type PreviewRef,
	postToPreview,
	previewOriginOf,
	readPreviewBridgeMessage,
} from "../lib/preview-bridge.js";
import { cn } from "../lib/utils.js";

const PREVIEW_PANE_STORAGE_KEY = "emdash-editor-preview-pane";
/** Reloads wait this long after the last save, so a run of autosaves reloads the page once. */
const RELOAD_DELAY_MS = 600;
const MOBILE_WIDTH_PX = 390;
/** Typing reaches the preview this long after the last keystroke. */
const DRAFT_DELAY_MS = 120;

type Width = "desktop" | "mobile";

function readPreviewPaneOpen(): boolean {
	if (typeof window === "undefined") return false;
	try {
		return window.localStorage.getItem(PREVIEW_PANE_STORAGE_KEY) === "open";
	} catch {
		return false;
	}
}

function writePreviewPaneOpen(open: boolean): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(PREVIEW_PANE_STORAGE_KEY, open ? "open" : "closed");
	} catch {}
}

/** Whether the editor shows the preview beside it. Remembered across entries and visits. */
export function usePreviewPane(): { open: boolean; toggle: () => void; close: () => void } {
	const [open, setOpen] = React.useState(readPreviewPaneOpen);
	const toggle = React.useCallback(() => {
		setOpen((current) => {
			writePreviewPaneOpen(!current);
			return !current;
		});
	}, []);
	const close = React.useCallback(() => {
		writePreviewPaneOpen(false);
		setOpen(false);
	}, []);
	return { open, toggle, close };
}

export interface PreviewPaneToggleProps {
	open: boolean;
	onClick: () => void;
	controls: string;
	disabled?: boolean;
}

/** Shows or hides the preview beside the editor. Its label names what a click does. */
export function PreviewPaneToggle({ open, onClick, controls, disabled }: PreviewPaneToggleProps) {
	const { t } = useLingui();
	const label = open ? t`Hide the site beside the editor` : t`Show the site beside the editor`;
	return (
		<Button
			variant="ghost"
			shape="square"
			size="sm"
			type="button"
			disabled={disabled}
			onClick={onClick}
			aria-controls={controls}
			aria-expanded={open}
			aria-label={label}
			title={label}
			icon={<Browser />}
		/>
	);
}

/**
 * What the previewed page can tell the editor, with `window.parent.postMessage`:
 * that a visitor clicked the section with `key` (the block's `_key`), or asks to move
 * that section to position `to`. Only messages from the preview's own frame and
 * origin are read.
 */
export type PreviewMessage =
	| { type: "emdash:preview:select-section"; key: string }
	| { type: "emdash:preview:move-section"; key: string; to: number };

export function readPreviewMessage(data: unknown): PreviewMessage | null {
	if (typeof data !== "object" || data === null) return null;
	const message = data as Record<string, unknown>;
	if (typeof message.key !== "string" || message.key === "" || message.key.length > 200)
		return null;
	if (message.type === "emdash:preview:select-section") {
		return { type: message.type, key: message.key };
	}
	if (
		message.type === "emdash:preview:move-section" &&
		typeof message.to === "number" &&
		Number.isSafeInteger(message.to) &&
		message.to >= 0
	) {
		return { type: message.type, key: message.key, to: message.to };
	}
	return null;
}

/** An entry the preview offers to open: one a link leads to, or one a click landed on. */
export interface PreviewEntryTarget extends PreviewEntry {
	field?: string;
	/** The entry's title, when known. */
	label?: string;
}

/** Click-to-edit: what the pane exchanges with a site that runs the preview bridge. */
export interface PreviewBridgeProps {
	/** The entry being edited. */
	entry: PreviewEntry;
	/** The form's text values by field path, shown live in the preview while typing. */
	textValues: Record<string, string>;
	/** The field the editor is in, outlined in the preview. */
	highlightField: string | null;
	/** A click in the preview on one of this entry's fields. */
	onSelectField: (field: string) => void;
	/** Sections dragged into a new order in the preview. */
	onReorder: (field: string, keys: string[]) => void;
	/** Finds the entry shown at a path on the site, if any. */
	resolvePath: (path: string) => Promise<PreviewEntryTarget | null>;
	onOpenEntry: (target: PreviewEntryTarget) => void;
}

type Offer =
	| { status: "loading"; path: string }
	| { status: "found"; path?: string; target: PreviewEntryTarget }
	| { status: "missing"; path: string };

export interface EditorPreviewPaneProps {
	id: string;
	/** Resolves a fresh, signed preview URL for the entry's saved draft. */
	resolveUrl: () => Promise<string>;
	/** Changes whenever a save lands, which reloads the preview. */
	version: string | number | null;
	onClose: () => void;
	/** A section clicked or moved in the preview. */
	onMessage?: (message: PreviewMessage) => void;
	className?: string;
	bridge?: PreviewBridgeProps;
}

function sameEntry(a: PreviewEntry, b: PreviewEntry): boolean {
	return a.collection === b.collection && a.id === b.id;
}

function changedValues(
	previous: Record<string, string>,
	values: Record<string, string>,
): { previous: Record<string, string>; values: Record<string, string> } | null {
	const before: Record<string, string> = {};
	const after: Record<string, string> = {};
	for (const [path, value] of Object.entries(values)) {
		const old = previous[path];
		if (old === undefined || old === value) continue;
		before[path] = old;
		after[path] = value;
	}
	return Object.keys(after).length > 0 ? { previous: before, values: after } : null;
}

/**
 * The entry's preview, beside the editor, reloaded after each save. With `bridge`, a site that
 * runs the preview bridge also gets click-to-edit, live text and section dragging.
 */
export function EditorPreviewPane({
	id,
	resolveUrl,
	version,
	onClose,
	onMessage,
	className,
	bridge,
}: EditorPreviewPaneProps) {
	const { t } = useLingui();
	const [url, setUrl] = React.useState<string | null>(null);
	const [failed, setFailed] = React.useState(false);
	const [loading, setLoading] = React.useState(true);
	const [width, setWidth] = React.useState<Width>("desktop");
	const [reloads, setReloads] = React.useState(0);
	const resolveRef = React.useRef(resolveUrl);
	resolveRef.current = resolveUrl;
	const firstLoadRef = React.useRef(true);
	const frameRef = React.useRef<HTMLIFrameElement>(null);
	const [connected, setConnected] = React.useState(false);
	const [offer, setOffer] = React.useState<Offer | null>(null);
	const bridgeRef = React.useRef(bridge);
	bridgeRef.current = bridge;
	const sentTextRef = React.useRef<Record<string, string>>({});
	const previewOrigin = previewOriginOf(url);
	const reorderLabel = t`Drag to reorder this section`;

	React.useEffect(() => {
		if (!bridgeRef.current) return;
		const onBridgeMessage = (event: MessageEvent) => {
			const current = bridgeRef.current;
			const message = readPreviewBridgeMessage(
				event,
				frameRef.current?.contentWindow,
				previewOrigin,
			);
			if (!current || !message) return;
			if (message.type === "ready") {
				sentTextRef.current = current.textValues;
				setConnected(true);
				return;
			}
			if (message.type === "select") {
				const ref: PreviewRef = message.ref;
				if (sameEntry(ref, current.entry)) {
					setOffer(null);
					if (ref.field) current.onSelectField(ref.field);
				} else {
					setOffer({
						status: "found",
						target: { collection: ref.collection, id: ref.id, field: ref.field },
					});
				}
				return;
			}
			if (message.type === "reorder") {
				if (sameEntry(message, current.entry)) current.onReorder(message.field, message.keys);
				return;
			}
			const path = message.path;
			setOffer({ status: "loading", path });
			const showResult = async () => {
				const target = await current.resolvePath(path).catch(() => null);
				setOffer((shown) =>
					shown?.status === "loading" && shown.path === path
						? target
							? { status: "found", path, target }
							: { status: "missing", path }
						: shown,
				);
			};
			void showResult();
		};
		window.addEventListener("message", onBridgeMessage);
		return () => window.removeEventListener("message", onBridgeMessage);
	}, [previewOrigin]);

	const highlightField = bridge?.highlightField ?? null;
	React.useEffect(() => {
		const current = bridgeRef.current;
		if (!connected || !current) return;
		postToPreview(frameRef.current?.contentWindow, previewOrigin, {
			type: "highlight",
			entry: current.entry,
			field: highlightField,
		});
	}, [connected, highlightField, previewOrigin]);

	const textValues = bridge?.textValues;
	React.useEffect(() => {
		const current = bridgeRef.current;
		if (!connected || !current || !textValues) return;
		const timer = setTimeout(() => {
			const changed = changedValues(sentTextRef.current, textValues);
			sentTextRef.current = textValues;
			if (!changed) return;
			postToPreview(frameRef.current?.contentWindow, previewOrigin, {
				type: "draft",
				entry: current.entry,
				...changed,
			});
		}, DRAFT_DELAY_MS);
		return () => clearTimeout(timer);
	}, [connected, textValues, previewOrigin]);

	const handleFrameLoad = () => {
		setLoading(false);
		setConnected(false);
		if (!bridgeRef.current) return;
		postToPreview(frameRef.current?.contentWindow, previewOrigin, {
			type: "init",
			labels: { reorder: reorderLabel },
		});
	};

	React.useEffect(() => {
		let cancelled = false;
		const load = async () => {
			setLoading(true);
			try {
				const next = await resolveRef.current();
				if (cancelled) return;
				setFailed(false);
				setUrl(next);
			} catch {
				if (cancelled) return;
				setFailed(true);
				setLoading(false);
			}
		};
		if (firstLoadRef.current) {
			firstLoadRef.current = false;
			void load();
			return () => {
				cancelled = true;
			};
		}
		const timer = setTimeout(load, RELOAD_DELAY_MS);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [version, reloads]);

	const onMessageRef = React.useRef(onMessage);
	onMessageRef.current = onMessage;
	React.useEffect(() => {
		if (!url) return;
		let origin: string;
		try {
			origin = new URL(url, window.location.href).origin;
		} catch {
			return;
		}
		// An opaque origin ("null") is shared by every sandboxed or data: frame, so it proves nothing.
		if (origin === "null") return;
		const listener = (event: MessageEvent) => {
			if (event.origin !== origin || event.source !== frameRef.current?.contentWindow) return;
			const message = readPreviewMessage(event.data);
			if (message) onMessageRef.current?.(message);
		};
		window.addEventListener("message", listener);
		return () => window.removeEventListener("message", listener);
	}, [url]);

	const shown = url ? displayAddress(url) : null;

	return (
		<section
			id={id}
			aria-label={t`Preview`}
			className={cn("flex min-h-0 flex-col border-s border-kumo-line bg-kumo-base", className)}
		>
			<div className="flex h-11 shrink-0 items-center gap-1 border-b border-kumo-line px-2">
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					type="button"
					aria-pressed={width === "desktop"}
					className={width === "desktop" ? "bg-kumo-tint" : undefined}
					aria-label={t`Desktop width`}
					title={t`Desktop width`}
					onClick={() => setWidth("desktop")}
					icon={<DesktopTower />}
				/>
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					type="button"
					aria-pressed={width === "mobile"}
					className={width === "mobile" ? "bg-kumo-tint" : undefined}
					aria-label={t`Phone width`}
					title={t`Phone width`}
					onClick={() => setWidth("mobile")}
					icon={<DeviceMobile />}
				/>
				<span
					className="min-w-0 flex-1 truncate px-2 text-center text-xs text-kumo-subtle"
					dir="ltr"
					title={shown ?? undefined}
				>
					{shown}
				</span>
				{loading && url ? <Loader size="sm" aria-label={t`Reloading preview`} /> : null}
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					type="button"
					aria-label={t`Reload preview`}
					title={t`Reload preview`}
					onClick={() => setReloads((count) => count + 1)}
					icon={<ArrowClockwise />}
				/>
				{url ? (
					<LinkButton
						href={url}
						external
						variant="ghost"
						shape="square"
						size="sm"
						aria-label={t`Open preview in a new tab`}
						title={t`Open preview in a new tab`}
						icon={<ArrowSquareOut className="rtl:-scale-x-100" />}
					/>
				) : null}
				<Button
					variant="ghost"
					shape="square"
					size="sm"
					type="button"
					aria-label={t`Close preview`}
					title={t`Close preview`}
					onClick={onClose}
					icon={<X />}
				/>
			</div>
			{offer ? (
				<PreviewOffer
					offer={offer}
					onOpen={(target) => {
						setOffer(null);
						bridgeRef.current?.onOpenEntry(target);
					}}
					onDismiss={() => setOffer(null)}
				/>
			) : null}
			<div className="relative flex min-h-0 flex-1 justify-center overflow-auto bg-kumo-tint">
				{failed ? (
					<p role="alert" className="m-auto max-w-xs p-6 text-center text-sm text-kumo-subtle">
						{t`The preview couldn’t be loaded. Save your changes, then reload the preview.`}
					</p>
				) : url ? (
					<iframe
						ref={frameRef}
						key={url}
						src={url}
						title={t`Preview of this entry`}
						onLoad={handleFrameLoad}
						data-click-to-edit={connected ? "" : undefined}
						className={cn(
							"h-full border-0 bg-white",
							width === "mobile" ? "shrink-0 border-x border-kumo-line" : "w-full",
						)}
						style={width === "mobile" ? { width: MOBILE_WIDTH_PX } : undefined}
					/>
				) : (
					<div className="m-auto">
						<Loader aria-label={t`Loading preview`} />
					</div>
				)}
			</div>
		</section>
	);
}

function PreviewOffer({
	offer,
	onOpen,
	onDismiss,
}: {
	offer: Offer;
	onOpen: (target: PreviewEntryTarget) => void;
	onDismiss: () => void;
}) {
	const { t } = useLingui();
	const path = offer.path;
	const title = offer.status === "found" ? offer.target.label : undefined;
	let message: string;
	if (offer.status === "loading") message = t`Finding the entry for ${path}…`;
	else if (offer.status === "missing") message = t`${path} isn’t an entry you can edit here.`;
	else if (path && title) message = t`${path} shows “${title}”.`;
	else if (path) message = t`${path} shows another entry.`;
	else message = t`That part of the page belongs to another entry.`;
	return (
		<div
			role="status"
			className="flex shrink-0 items-center gap-2 border-b border-kumo-line bg-kumo-elevated px-3 py-2 text-sm"
		>
			<span className="min-w-0 flex-1 truncate" title={message}>
				{message}
			</span>
			{offer.status === "found" ? (
				<Button size="sm" variant="primary" type="button" onClick={() => onOpen(offer.target)}>
					{t`Edit that entry`}
				</Button>
			) : null}
			<Button size="sm" variant="ghost" type="button" onClick={onDismiss}>
				{t`Dismiss`}
			</Button>
		</div>
	);
}

/** The address bar text: host and path, without the preview token. */
function displayAddress(url: string): string {
	try {
		const parsed = new URL(url, window.location.href);
		parsed.searchParams.delete("_preview");
		const query = parsed.searchParams.toString();
		return `${parsed.host}${parsed.pathname}${query ? `?${query}` : ""}`;
	} catch {
		return url;
	}
}
