/**
 * Fields of a site's settings in an organization: its logo, its hostnames,
 * and its content languages.
 */

import { Badge, Button, Checkbox, Input, LayerDialog, Loader } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ImageSquare, Plus, Star, Trash, UploadSimple } from "@phosphor-icons/react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	setSiteLogo,
	uploadSiteLogo,
	type OrganizationSite,
	type SiteLogo,
} from "../../lib/api/multisite.js";
import { fetchSharedMedia } from "../../lib/api/shared-media.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { normalizeHostname } from "./hostnames.js";

const LOGO_UPLOAD_TYPES = "image/png,image/jpeg,image/webp,image/gif,image/avif";
const LOGO_PAGE_SIZE = 30;

/** A hostname another site already answers on, from a refused save. */
export interface HostnameConflict {
	hostname: string;
	siteName: string | null;
}

export function SiteLogoField({ site }: { site: OrganizationSite }) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const fileInput = React.useRef<HTMLInputElement>(null);
	const [logo, setLogo] = React.useState<SiteLogo | null>(site.logo ?? null);
	const [picking, setPicking] = React.useState(false);
	React.useEffect(() => setLogo(site.logo ?? null), [site.id, site.logo]);

	const onSaved = (next: SiteLogo | null) => {
		setLogo(next);
		void queryClient.invalidateQueries({ queryKey: ["multisite"] });
	};
	const upload = useMutation({
		mutationFn: (file: File) => uploadSiteLogo(site.id, file),
		onSuccess: onSaved,
	});
	const choose = useMutation({
		mutationFn: (mediaId: string | null) => setSiteLogo(site.id, mediaId),
		onSuccess: (next) => {
			onSaved(next);
			setPicking(false);
		},
	});
	const pending = upload.isPending || choose.isPending;

	return (
		<div className="grid gap-2">
			<span className="text-sm font-medium">{t`Logo`}</span>
			<div className="flex flex-wrap items-center gap-3">
				<div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-kumo-line bg-white">
					{logo?.url ? (
						<img
							src={logo.url}
							alt={t`Logo of ${site.name}`}
							className="size-full object-contain p-1"
						/>
					) : (
						<ImageSquare className="size-6 text-kumo-subtle" aria-hidden="true" />
					)}
				</div>
				<div className="flex flex-wrap gap-2">
					<input
						ref={fileInput}
						type="file"
						accept={LOGO_UPLOAD_TYPES}
						className="hidden"
						aria-label={t`Upload a logo`}
						onChange={(event) => {
							const file = event.target.files?.[0];
							event.target.value = "";
							if (file) upload.mutate(file);
						}}
					/>
					<Button
						variant="secondary"
						size="sm"
						icon={pending && upload.isPending ? <Loader size="sm" /> : <UploadSimple />}
						disabled={pending}
						onClick={() => fileInput.current?.click()}
					>
						{upload.isPending ? t`Uploading...` : t`Upload`}
					</Button>
					<Button
						variant="secondary"
						size="sm"
						icon={<ImageSquare />}
						disabled={pending}
						onClick={() => setPicking(true)}
					>
						{t`Choose from media`}
					</Button>
					{logo && (
						<Button
							variant="ghost"
							size="sm"
							icon={<Trash />}
							disabled={pending}
							onClick={() => choose.mutate(null)}
						>
							{t`Remove`}
						</Button>
					)}
				</div>
			</div>
			<p className="text-sm text-kumo-subtle">
				{logo && !logo.url
					? t`The logo is saved, but this site's media has no public address yet. Give the site a hostname to show it.`
					: t`Saved to the site's media library and its settings right away.`}
			</p>
			<DialogError message={getMutationError(upload.error ?? (picking ? null : choose.error))} />
			<LogoPickerDialog
				site={site}
				open={picking}
				pending={choose.isPending}
				error={choose.error}
				onPick={(mediaId) => choose.mutate(mediaId)}
				onClose={() => {
					if (choose.isPending) return;
					choose.reset();
					setPicking(false);
				}}
			/>
		</div>
	);
}

function LogoPickerDialog({
	site,
	open,
	pending,
	error,
	onPick,
	onClose,
}: {
	site: OrganizationSite;
	open: boolean;
	pending: boolean;
	error: unknown;
	onPick: (mediaId: string) => void;
	onClose: () => void;
}) {
	const { t } = useLingui();
	const media = useInfiniteQuery({
		queryKey: ["multisite", "logo-media", site.id],
		queryFn: ({ pageParam }) =>
			fetchSharedMedia(site.id, { cursor: pageParam, limit: LOGO_PAGE_SIZE, mimeType: "image/" }),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor,
		enabled: open,
	});
	const items = media.data?.pages.flatMap((page) => page.items) ?? [];

	return (
		<LayerDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
			<LayerDialog.Content>
				<LayerDialog.Title>{t`Choose a logo`}</LayerDialog.Title>
				<LayerDialog.Description>{t`Images in the media library of ${site.name}.`}</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-4">
						{media.isLoading ? (
							<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
								<Loader size="sm" />
								<span>{t`Loading...`}</span>
							</div>
						) : items.length === 0 && !media.error ? (
							<p className="text-sm text-kumo-subtle">{t`This site has no images yet. Upload one instead.`}</p>
						) : (
							<ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
								{items.map((item) => (
									<li key={item.id}>
										<button
											type="button"
											disabled={pending}
											onClick={() => onPick(item.id)}
											aria-label={t`Use ${item.filename}`}
											className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border border-kumo-line bg-white p-1 hover:border-kumo-brand focus-visible:outline-2 focus-visible:outline-kumo-brand disabled:opacity-50"
										>
											{item.previewUrl ? (
												<img
													src={item.previewUrl}
													alt={item.alt ?? ""}
													className="size-full object-contain"
												/>
											) : (
												<ImageSquare className="size-6 text-kumo-subtle" aria-hidden="true" />
											)}
										</button>
									</li>
								))}
							</ul>
						)}
						{media.hasNextPage && (
							<Button
								variant="secondary"
								className="justify-self-center"
								disabled={media.isFetchingNextPage}
								onClick={() => void media.fetchNextPage()}
							>
								{media.isFetchingNextPage ? t`Loading...` : t`Load more`}
							</Button>
						)}
						<DialogError message={getMutationError(error ?? media.error)} />
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions>
					<LayerDialog.Action onClick={onClose}>{t`Cancel`}</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

/** Every hostname of a site, the primary one first. */
export function HostnamesField({
	value,
	onChange,
	conflicts,
}: {
	value: string[];
	onChange: (hostnames: string[]) => void;
	conflicts: HostnameConflict[];
}) {
	const { t } = useLingui();
	const [draft, setDraft] = React.useState("");
	const [draftError, setDraftError] = React.useState<string | null>(null);
	const inputId = React.useId();

	const add = () => {
		if (!draft.trim()) return;
		const hostname = normalizeHostname(draft);
		if (!hostname) {
			setDraftError(t`Enter a domain name such as www.example.com.`);
			return;
		}
		if (value.includes(hostname)) {
			setDraftError(t`This site already has ${hostname}.`);
			return;
		}
		onChange([...value, hostname]);
		setDraft("");
		setDraftError(null);
	};

	return (
		<div className="grid grid-cols-1 gap-2">
			<label htmlFor={inputId} className="text-sm font-medium">
				{t`Hostnames`}
			</label>
			{value.length > 0 ? (
				<ul className="grid grid-cols-1 divide-y divide-kumo-line rounded-lg border border-kumo-line">
					{value.map((hostname, index) => {
						const conflict = conflicts.find((candidate) => candidate.hostname === hostname);
						return (
							<li key={hostname} className="flex items-center gap-2 px-3 py-2">
								<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
									<bdi dir="ltr" className="block min-w-0 max-w-full truncate text-sm">
										{hostname}
									</bdi>
									{index === 0 && <Badge variant="primary">{t`Primary`}</Badge>}
									{conflict && (
										<Badge variant="error">
											{conflict.siteName ? t`Used by ${conflict.siteName}` : t`Used by the admin`}
										</Badge>
									)}
								</div>
								{index > 0 && (
									<Button
										variant="ghost"
										size="sm"
										icon={<Star />}
										onClick={() =>
											onChange([hostname, ...value.filter((other) => other !== hostname)])
										}
									>
										{t`Make primary`}
									</Button>
								)}
								<Button
									variant="ghost"
									shape="square"
									size="sm"
									aria-label={t`Remove ${hostname}`}
									onClick={() => onChange(value.filter((other) => other !== hostname))}
								>
									<Trash className="size-4" />
								</Button>
							</li>
						);
					})}
				</ul>
			) : (
				<p className="text-sm text-kumo-subtle">{t`No domain yet. The site can't be visited until it has one.`}</p>
			)}
			<div className="flex items-start gap-2">
				<div className="min-w-0 flex-1">
					<Input
						id={inputId}
						className="w-full"
						dir="ltr"
						aria-label={t`Add a hostname`}
						placeholder="www.example.com"
						value={draft}
						error={draftError ?? undefined}
						onChange={(event) => {
							setDraft(event.target.value);
							setDraftError(null);
						}}
						onKeyDown={(event) => {
							if (event.key !== "Enter") return;
							event.preventDefault();
							add();
						}}
					/>
				</div>
				<Button variant="secondary" icon={<Plus />} disabled={!draft.trim()} onClick={add}>
					{t`Add`}
				</Button>
			</div>
			<p className="text-sm text-kumo-subtle">
				{t`The primary hostname is the site's main address. Point each domain at this deployment.`}
			</p>
		</div>
	);
}

/** The content languages a site uses, out of the ones the deployment configures. */
export function SiteLanguagesField({
	contentLocales,
	value,
	onChange,
}: {
	contentLocales: { defaultLocale: string; locales: string[] };
	value: string[] | null;
	onChange: (locales: string[]) => void;
}) {
	const { t, i18n } = useLingui();
	const selected = new Set(value ?? contentLocales.locales);
	const names = React.useMemo(() => {
		try {
			return new Intl.DisplayNames([i18n.locale], { type: "language" });
		} catch {
			return null;
		}
	}, [i18n.locale]);
	const label = (code: string) => {
		try {
			return names?.of(code) ?? code;
		} catch {
			return code;
		}
	};

	return (
		<fieldset className="grid gap-2">
			<legend className="mb-2 text-sm font-medium">{t`Content languages`}</legend>
			{contentLocales.locales.map((locale) => {
				const isDefault = locale === contentLocales.defaultLocale;
				const name = label(locale);
				return (
					<Checkbox
						key={locale}
						checked={selected.has(locale)}
						disabled={isDefault}
						label={isDefault ? t`${name} (default)` : name}
						onCheckedChange={(checked) => {
							const next = new Set(selected);
							if (checked) next.add(locale);
							else next.delete(locale);
							onChange(contentLocales.locales.filter((candidate) => next.has(candidate)));
						}}
					/>
				);
			})}
			<p className="text-sm text-kumo-subtle">
				{t`The admin shows a language switch and translations only for sites with more than one language.`}
			</p>
		</fieldset>
	);
}
