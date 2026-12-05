/**
 * A company's brand kit: its colours and fonts as a form, and the logos, icon
 * and approved photography from its Group library folder.
 */

import { Banner, Button, Input, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Plus, Trash } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	fetchBrandKit,
	saveBrandKit,
	type BrandKit,
	type BrandRole,
	type BrandToken,
} from "../../lib/api/group-media.js";
import { getMutationError } from "../DialogError.js";
import { SaveButton } from "../SaveButton.js";
import { SettingRow, SettingsSection } from "../settings/SettingsLayout.js";
import { useBrandRoleLabels } from "./group-library-labels.js";

interface TokenDraft extends BrandToken {
	key: number;
}

let nextTokenKey = 0;
const toDrafts = (tokens: BrandToken[]) =>
	tokens.map((token) => ({ ...token, key: nextTokenKey++ }));
const clean = (drafts: TokenDraft[]) =>
	drafts
		.filter((draft) => draft.name.trim() || draft.value.trim())
		.map((draft) => ({ name: draft.name.trim(), value: draft.value.trim() }));

const HEX_COLOUR = /^#[0-9a-f]{6}$/i;
const ROLE_ORDER: BrandRole[] = ["logo_light", "logo_dark", "icon", "photography"];

export function BrandKitPanel({ orgId }: { orgId: string }) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toast = useKumoToastManager();
	const roleLabels = useBrandRoleLabels();
	const queryKey = ["group-media", "brand-kit", orgId];
	const kitQuery = useQuery({ queryKey, queryFn: () => fetchBrandKit(orgId) });
	const [colours, setColours] = React.useState<TokenDraft[]>([]);
	const [fonts, setFonts] = React.useState<TokenDraft[]>([]);
	const [saved, setSaved] = React.useState("");
	const formId = React.useId();

	const load = React.useCallback((kit: BrandKit) => {
		setColours(toDrafts(kit.colours));
		setFonts(toDrafts(kit.fonts));
		setSaved(JSON.stringify({ colours: kit.colours, fonts: kit.fonts }));
	}, []);
	React.useEffect(() => {
		if (kitQuery.data) load(kitQuery.data);
	}, [kitQuery.data, load]);

	const save = useMutation({
		mutationFn: () => saveBrandKit(orgId, { colours: clean(colours), fonts: clean(fonts) }),
		onSuccess: (kit) => {
			queryClient.setQueryData(queryKey, kit);
			toast.add({ title: t`Brand kit saved`, variant: "success", timeout: 3000 });
		},
	});

	if (kitQuery.isLoading) {
		return (
			<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
				<Loader size="sm" />
				<span>{t`Loading...`}</span>
			</div>
		);
	}
	const kit = kitQuery.data;
	if (!kit) {
		return (
			<Banner
				variant="error"
				role="alert"
				title={t`Failed to load the brand kit`}
				description={getMutationError(kitQuery.error) ?? undefined}
			/>
		);
	}

	const isDirty = JSON.stringify({ colours: clean(colours), fonts: clean(fonts) }) !== saved;
	const invalid = [...colours, ...fonts].some(
		(draft) =>
			(draft.name.trim() || draft.value.trim()) && (!draft.name.trim() || !draft.value.trim()),
	);

	const tokenRows = (
		drafts: TokenDraft[],
		setDrafts: (next: TokenDraft[]) => void,
		kind: "colour" | "font",
	) =>
		drafts.map((draft) => {
			const change = (changes: Partial<BrandToken>) =>
				setDrafts(
					drafts.map((entry) => (entry.key === draft.key ? { ...entry, ...changes } : entry)),
				);
			const name = draft.name.trim() || (kind === "colour" ? t`this colour` : t`this font`);
			return (
				<SettingRow key={draft.key} className="flex flex-wrap items-end gap-3">
					<div className="min-w-40 flex-1">
						<Input
							label={t`Name`}
							placeholder={kind === "colour" ? t`Primary` : t`Headings`}
							value={draft.name}
							onChange={(event) => change({ name: event.target.value })}
						/>
					</div>
					{kind === "colour" && (
						<input
							type="color"
							aria-label={t`Pick ${name}`}
							className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-kumo-line bg-kumo-base"
							value={HEX_COLOUR.test(draft.value) ? draft.value : "#000000"}
							onChange={(event) => change({ value: event.target.value })}
						/>
					)}
					<div className="min-w-40 flex-1">
						<Input
							dir="ltr"
							label={kind === "colour" ? t`Colour` : t`Font family`}
							placeholder={kind === "colour" ? "#1A2B3C" : "Inter, sans-serif"}
							value={draft.value}
							onChange={(event) => change({ value: event.target.value })}
						/>
					</div>
					<Button
						variant="ghost"
						shape="square"
						aria-label={t`Remove ${name}`}
						onClick={() => setDrafts(drafts.filter((entry) => entry.key !== draft.key))}
					>
						<Trash className="h-4 w-4 text-kumo-danger" aria-hidden="true" />
					</Button>
				</SettingRow>
			);
		});

	return (
		<div className="grid gap-6 pb-2">
			<form
				id={formId}
				className="grid gap-6"
				onSubmit={(event) => {
					event.preventDefault();
					if (!invalid) save.mutate();
				}}
			>
				<SettingsSection
					title={t`Colours`}
					description={t`The colours ${kit.orgName} uses, by name.`}
				>
					{tokenRows(colours, setColours, "colour")}
					<SettingRow>
						<Button
							variant="secondary"
							icon={<Plus aria-hidden="true" />}
							onClick={() => setColours([...colours, { key: nextTokenKey++, name: "", value: "" }])}
						>
							{t`Add a colour`}
						</Button>
					</SettingRow>
				</SettingsSection>
				<SettingsSection
					title={t`Fonts`}
					description={t`The typefaces ${kit.orgName} uses, by role.`}
				>
					{tokenRows(fonts, setFonts, "font")}
					<SettingRow>
						<Button
							variant="secondary"
							icon={<Plus aria-hidden="true" />}
							onClick={() => setFonts([...fonts, { key: nextTokenKey++, name: "", value: "" }])}
						>
							{t`Add a font`}
						</Button>
					</SettingRow>
				</SettingsSection>
				{invalid && (
					<p role="alert" className="text-sm text-kumo-danger">
						{t`Each colour and font needs a name and a value.`}
					</p>
				)}
				{save.error && (
					<Banner
						variant="error"
						role="alert"
						title={t`Failed to save the brand kit`}
						description={getMutationError(save.error) ?? undefined}
					/>
				)}
				<div className="flex justify-end">
					<SaveButton type="submit" isDirty={isDirty && !invalid} isSaving={save.isPending} />
				</div>
			</form>

			<SettingsSection
				title={t`Logos and photography`}
				description={t`Assets in ${kit.orgName}'s folder marked for the brand kit. Mark an asset from its details.`}
			>
				{kit.assets.length === 0 ? (
					<SettingRow>
						<p className="text-sm text-kumo-subtle">{t`No brand assets yet.`}</p>
					</SettingRow>
				) : (
					ROLE_ORDER.map((role) => {
						const assets = kit.assets.filter((asset) => asset.brandRole === role);
						if (assets.length === 0) return null;
						return (
							<SettingRow key={role} className="grid gap-2">
								<h3 className="text-sm font-medium">{roleLabels[role]}</h3>
								<ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
									{assets.map((asset) => (
										<li key={asset.id} className="grid min-w-0 gap-1">
											<img
												src={asset.url}
												alt={asset.alt ?? ""}
												className={`aspect-video w-full rounded-lg object-contain ring ring-kumo-line ${role === "logo_dark" ? "bg-kumo-contrast" : "emdash-media-transparency-grid"}`}
											/>
											<span className="truncate text-sm text-kumo-subtle" dir="auto">
												{asset.filename}
											</span>
										</li>
									))}
								</ul>
							</SettingRow>
						);
					})
				)}
			</SettingsSection>
		</div>
	);
}
