/**
 * SandboxedPluginPage
 *
 * Renders a plugin's admin page using Block Kit. Sends page_load/block_action/form_submit
 * interactions to the plugin's admin route and renders the returned blocks.
 */

import { Loader } from "@cloudflare/kumo";
import { BlockRenderer } from "@emdash-cms/blocks";
import type { Block, BlockInteraction, BlockResponse, PageQuery } from "@emdash-cms/blocks";
import { useLingui } from "@lingui/react/macro";
import { WarningCircle } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { apiFetch, API_BASE } from "../lib/api/client.js";
import { BlockKitStrings } from "../lib/block-strings.js";
import { downloadPluginFile, PluginDownloadError } from "../lib/plugin-download.js";
import { usePluginLinkResolver } from "../lib/plugin-link-resolver.js";
import { BlockKitTable } from "./BlockKitTable.js";
import { DetailsPanel } from "./DetailsPanel.js";

interface SandboxedPluginPageProps {
	pluginId: string;
	page: string;
	/** The page's URL query string, without `?`. */
	search?: string;
	/** Replaces the page's URL query string when the plugin sets `query` in a response. */
	onSearchChange?: (search: string) => void;
}

const BLOCK_OVERRIDES = { table: BlockKitTable };

function parseQuery(search: string): PageQuery {
	return Object.fromEntries(new URLSearchParams(search));
}

function serializeQuery(query: PageQuery): string {
	return new URLSearchParams(query).toString();
}

export function SandboxedPluginPage({
	pluginId,
	page,
	search = "",
	onSearchChange,
}: SandboxedPluginPageProps) {
	const { t } = useLingui();
	const searchStr = serializeQuery(parseQuery(search));
	const [blocks, setBlocks] = useState<Block[]>([]);
	const [loading, setLoading] = useState(true);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [toast, setToast] = useState<BlockResponse["toast"] | null>(null);
	const [panel, setPanel] = useState<BlockResponse["panel"] | null>(null);
	const requestGeneration = useRef(0);
	const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	// The query the current blocks were drawn for, so a query the plugin set itself doesn't reload the page.
	const drawnQuery = useRef<string | null>(null);
	const currentQuery = useRef(searchStr);
	currentQuery.current = searchStr;
	const linkedBlocks = useMemo(
		() => (panel ? [...blocks, ...panel.blocks] : blocks),
		[blocks, panel],
	);
	const resolveLinkTarget = usePluginLinkResolver(pluginId, linkedBlocks);

	const showToast = useCallback((next: NonNullable<BlockResponse["toast"]>, generation: number) => {
		setToast(next);
		toastTimer.current = setTimeout(() => {
			if (generation === requestGeneration.current) setToast(null);
			toastTimer.current = null;
		}, 4000);
	}, []);

	const replaceQuery = useCallback(
		(query: PageQuery) => {
			const next = serializeQuery(query);
			drawnQuery.current = next;
			if (next !== currentQuery.current) onSearchChange?.(next);
		},
		[onSearchChange],
	);

	// Send an interaction to the plugin admin route
	const sendInteraction = useCallback(
		async (interaction: BlockInteraction, showLoading = false) => {
			const generation = ++requestGeneration.current;
			if (toastTimer.current) clearTimeout(toastTimer.current);
			toastTimer.current = null;
			setToast(null);
			if (showLoading) {
				setLoading(true);
				setError(null);
			} else {
				setPending(true);
			}
			const query = parseQuery(currentQuery.current);
			try {
				const withQuery = Object.keys(query).length > 0 ? { query } : {};
				const requestInteraction =
					interaction.type === "page_load"
						? { ...interaction, ...withQuery }
						: { ...interaction, page, ...withQuery };
				const response = await apiFetch(`${API_BASE}/plugins/${pluginId}/admin`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(requestInteraction),
				});
				if (generation !== requestGeneration.current) return;

				if (!response.ok) {
					const text = await response.text();
					if (generation !== requestGeneration.current) return;
					setError(t`Plugin responded with ${response.status}: ${text}`);
					return;
				}

				const body = (await response.json()) as { data: BlockResponse };
				if (generation !== requestGeneration.current) return;
				const data = body.data;
				setBlocks(data.blocks);
				setPanel(data.panel ?? null);
				setError(null);
				drawnQuery.current = serializeQuery(query);
				if (data.query) replaceQuery(data.query);

				if (data.toast) showToast(data.toast, generation);
				if (data.download) {
					try {
						await downloadPluginFile(pluginId, data.download);
					} catch (downloadError) {
						if (generation !== requestGeneration.current) return;
						const status = downloadError instanceof PluginDownloadError ? downloadError.status : 0;
						showToast(
							{
								type: "error",
								message: status
									? t`The download failed (${status}).`
									: t`The download failed. Check your connection and try again.`,
							},
							generation,
						);
					}
				}
			} catch (err) {
				if (generation === requestGeneration.current) {
					setError(err instanceof Error ? err.message : t`Failed to communicate with plugin`);
				}
			} finally {
				if (generation === requestGeneration.current) {
					if (showLoading) setLoading(false);
					setPending(false);
				}
			}
		},
		[page, pluginId, replaceQuery, showToast, t],
	);

	// Load the page, and again when its query changes from outside, such as a link or Back.
	useEffect(() => {
		if (drawnQuery.current === searchStr) return;
		void sendInteraction({ type: "page_load", page }, drawnQuery.current === null);
	}, [sendInteraction, page, searchStr]);

	useEffect(
		() => () => {
			requestGeneration.current++;
			drawnQuery.current = null;
			if (toastTimer.current) clearTimeout(toastTimer.current);
		},
		[page, pluginId],
	);

	// Handle block actions
	const handleAction = useCallback(
		(interaction: BlockInteraction) => {
			void sendInteraction(interaction);
		},
		[sendInteraction],
	);

	if (loading) {
		return (
			<div className="flex items-center justify-center py-16">
				<Loader aria-label={t`Loading...`} className="text-kumo-subtle" />
			</div>
		);
	}

	if (error) {
		return (
			<div className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-6">
				<div className="flex items-start gap-3">
					<WarningCircle className="h-5 w-5 shrink-0 text-kumo-danger" />
					<div>
						<h3 className="font-semibold text-kumo-danger">{t`Plugin Error`}</h3>
						<p className="mt-1 text-sm text-kumo-subtle">{error}</p>
					</div>
				</div>
			</div>
		);
	}

	return (
		<BlockKitStrings>
			<div className="relative">
				{/* Toast notification */}
				{toast && (
					<div
						className={`fixed end-4 top-4 z-50 rounded-lg border px-4 py-3 text-sm shadow-lg ${
							toast.type === "success"
								? "border-kumo-success/50 bg-kumo-success-tint text-kumo-success"
								: toast.type === "error"
									? "border-kumo-danger/50 bg-kumo-danger/10 text-kumo-danger"
									: "border-kumo-info/50 bg-kumo-info-tint text-kumo-info"
						}`}
					>
						{toast.message}
					</div>
				)}

				<div
					aria-busy={pending || undefined}
					className={pending ? "opacity-60 transition-opacity" : "transition-opacity"}
				>
					<BlockRenderer
						blocks={blocks}
						onAction={handleAction}
						resolveLinkTarget={resolveLinkTarget}
						overrides={BLOCK_OVERRIDES}
					/>
				</div>
				{pending && (
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-0 flex items-center justify-center"
					>
						<Loader aria-label={t`Updating...`} className="text-kumo-subtle" />
					</div>
				)}
				<span role="status" className="sr-only">
					{pending ? t`Updating...` : ""}
				</span>
				{panel && (
					<DetailsPanel
						title={panel.title}
						onClose={() => {
							setPanel(null);
							void sendInteraction({ type: "block_action", action_id: panel.close_action_id });
						}}
					>
						<BlockRenderer
							blocks={panel.blocks}
							onAction={handleAction}
							resolveLinkTarget={resolveLinkTarget}
							overrides={BLOCK_OVERRIDES}
						/>
					</DetailsPanel>
				)}
			</div>
		</BlockKitStrings>
	);
}
