import { Badge, Button, DropdownMenu, Select, Toast } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { DotsThree, Pencil, Plus, Trash } from "@phosphor-icons/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import * as React from "react";

import { BylineFormDialog, type BylineFormValues } from "../components/BylineFormDialog.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { RowActionsMenu } from "../components/DataTable.js";
import { LocaleSwitcher, useI18nConfig } from "../components/LocaleSwitcher.js";
import { PagedDataTable, type PagedColumn } from "../components/PagedDataTable.js";
import { BYLINE_SCHEMA_NAV_ITEM } from "../components/Sidebar.js";
import { FILTER_CONTROL_CLASS, TableToolbarSearch } from "../components/TableToolbar.js";
import { TranslationsPanel } from "../components/TranslationsPanel.js";
import {
	createByline,
	createBylineTranslation,
	deleteByline,
	fetchBylineTranslations,
	fetchBylines,
	updateByline,
	type BylineSummary,
} from "../lib/api";
import { fetchManifest } from "../lib/api/client.js";
import { useCurrentUser } from "../lib/api/current-user.js";
import { useDebouncedValue } from "../lib/hooks.js";
import { cursorQuery, useCursorPages, useListUrlState } from "../lib/list-url-state.js";

function BylineTypeBadge({ byline }: { byline: BylineSummary }) {
	const { t } = useLingui();
	return (
		<Badge variant={byline.userId && !byline.isGuest ? "success" : "secondary"}>
			{byline.isGuest ? t`Guest` : byline.userId ? t`Linked user` : t`Unlinked`}
		</Badge>
	);
}

export function BylinesPage() {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = Toast.useToastManager();
	const navigate = useNavigate();
	const { locale: routeLocale } = useSearch({ from: "/_admin/bylines" });
	const list = useListUrlState();
	const setQuery = list.set;
	const submittedSearch = list.get("q");
	const typeParam = list.get("type");
	const guestFilter: "all" | "guest" | "linked" =
		typeParam === "guest" || typeParam === "linked" ? typeParam : "all";
	const [search, setSearch] = React.useState(submittedSearch);
	// The input stays bound to the raw `search`; the debounced value goes to the URL, which
	// drives the fetch, so typing stays responsive and the search survives a reload.
	const debouncedSearch = useDebouncedValue(search, 300);
	React.useEffect(() => setSearch(submittedSearch), [submittedSearch]);
	React.useEffect(() => {
		if (debouncedSearch !== submittedSearch) setQuery({ q: debouncedSearch, cursor: null });
		// Only a settled change of the typed search updates the URL.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [debouncedSearch]);
	const setGuestFilter = (value: "all" | "guest" | "linked") =>
		setQuery({ type: value === "all" ? null : value, cursor: null });
	const [selectedId, setSelectedId] = React.useState<string | null>(null);
	const [formOpen, setFormOpen] = React.useState(false);
	const [deleteTarget, setDeleteTarget] = React.useState<BylineSummary | null>(null);

	// Manifest powers the locale switcher: the configured locales + default
	// locale come from the site's emdash config, exposed on the manifest.
	const { data: manifest } = useQuery({
		queryKey: ["manifest"],
		queryFn: fetchManifest,
	});
	const i18n = useI18nConfig(manifest);
	const isMultiLocale = !!i18n && i18n.locales.length > 1;

	const { data: currentUser } = useCurrentUser();
	const canManageBylineSchema = (currentUser?.role ?? 0) >= BYLINE_SCHEMA_NAV_ITEM.minRole;
	// `activeLocale` is the URL search param when present, else the default.
	// Picker on a translated post can be expected to scope to the post's
	// locale (Phase 4 wires that up); for the bylines manager itself the
	// active locale just filters the list and seeds new bylines.
	const activeLocale = routeLocale ?? i18n?.defaultLocale ?? undefined;

	const handleLocaleChange = (locale: string) => {
		void navigate({
			to: "/bylines",
			search: { locale: locale || undefined },
		});
		// Switching locales invalidates the previously-selected byline (it
		// belongs to a different list); clear selection so the editor opens
		// in "create" mode at the new locale.
		setSelectedId(null);
	};

	const { cursor, limit } = cursorQuery(list);
	const { data, isFetching, error } = useQuery({
		queryKey: ["bylines", submittedSearch, guestFilter, activeLocale ?? null, cursor, limit],
		queryFn: () =>
			fetchBylines({
				search: submittedSearch || undefined,
				isGuest: guestFilter === "all" ? undefined : guestFilter === "guest",
				locale: activeLocale,
				cursor,
				limit,
			}),
		// Keep the current page on screen while the next one or a new search loads, so the
		// table keeps its size and the search field keeps focus.
		placeholderData: keepPreviousData,
	});
	const items = data?.items ?? [];
	const pagination = useCursorPages({
		state: list,
		listKey: `bylines|${submittedSearch}|${guestFilter}|${activeLocale ?? ""}`,
		nextCursor: data?.nextCursor,
		shown: items.length,
	});

	// The selected byline may be a sibling of the open byline reached via
	// TranslationsPanel, which isn't in the list; the form dialog loads it.
	const selected = items.find((item) => item.id === selectedId) ?? null;

	// Translations: only fetched when a multi-locale install has a byline
	// open. The panel renders one row per configured locale, with Translate
	// or Edit buttons depending on which siblings exist.
	const { data: translationsData } = useQuery({
		queryKey: ["byline-translations", selectedId],
		queryFn: () =>
			selectedId ? fetchBylineTranslations(selectedId) : Promise.resolve({ items: [] }),
		enabled: !!selectedId && isMultiLocale,
	});

	const deleteMutation = useMutation({
		mutationFn: (id: string) => deleteByline(id),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["bylines"] });
			setFormOpen(false);
			setSelectedId(null);
			setDeleteTarget(null);
			toastManager.add({ title: t`Byline deleted` });
		},
	});

	// Translate-this-byline action: creates a sibling row in the target locale
	// joined to the same translation_group. We track `pendingTranslationLocale`
	// so the TranslationsPanel can disable the right button while in flight.
	const [pendingTranslationLocale, setPendingTranslationLocale] = React.useState<string | null>(
		null,
	);
	const translateMutation = useMutation({
		mutationFn: (targetLocale: string) => {
			if (!selectedId) throw new Error("No byline selected");
			setPendingTranslationLocale(targetLocale);
			return createBylineTranslation(selectedId, { locale: targetLocale });
		},
		onSettled: () => {
			setPendingTranslationLocale(null);
		},
		onSuccess: (created) => {
			void queryClient.invalidateQueries({ queryKey: ["bylines"] });
			if (selectedId) {
				void queryClient.invalidateQueries({
					queryKey: ["byline-translations", selectedId],
				});
			}
			// Switch the admin locale to the new sibling's locale and open it
			// in the editor — same flow as menus/taxonomies after Translate.
			void navigate({
				to: "/bylines",
				search: { locale: created.locale },
			});
			setSelectedId(created.id);
		},
	});

	if (error) {
		return <div className="text-kumo-danger">{t`Failed to load bylines: ${error.message}`}</div>;
	}

	const openCreate = () => {
		setSelectedId(null);
		translateMutation.reset();
		setFormOpen(true);
	};
	const openEdit = (item: BylineSummary) => {
		setSelectedId(item.id);
		translateMutation.reset();
		setFormOpen(true);
	};
	const closeForm = () => {
		setFormOpen(false);
		setSelectedId(null);
		translateMutation.reset();
	};
	const saveByline = (values: BylineFormValues) =>
		selectedId
			? updateByline(selectedId, values)
			: createByline({ ...values, locale: activeLocale });
	const handleBylineSaved = (saved: BylineSummary) => {
		if (selectedId) {
			// Show the saved values straight away, before the list refetch returns.
			queryClient.setQueriesData<{ items: BylineSummary[] }>({ queryKey: ["bylines"] }, (old) =>
				old?.items
					? { ...old, items: old.items.map((item) => (item.id === saved.id ? saved : item)) }
					: old,
			);
		}
		void queryClient.invalidateQueries({ queryKey: ["bylines"] });
		setFormOpen(false);
		setSelectedId(null);
		toastManager.add({ title: selectedId ? t`Byline updated` : t`Byline created` });
	};

	const columns: PagedColumn<BylineSummary>[] = [
		{
			key: "name",
			label: t`Byline`,
			render: (item) => item.displayName,
		},
		{
			key: "slug",
			label: t`Slug`,
			width: "8rem",
			hideable: true,
			render: (item) => <bdi dir="ltr">/{item.slug}</bdi>,
			title: (item) => `/${item.slug}`,
		},
		{
			key: "bio",
			label: t`Bio`,
			hideable: true,
			render: (item) => item.bio ?? "",
			title: (item) => item.bio ?? undefined,
		},
		{
			key: "type",
			label: t`Type`,
			width: "7rem",
			hideable: true,
			render: (item) => <BylineTypeBadge byline={item} />,
			title: (item) => (item.isGuest ? t`Guest` : item.userId ? t`Linked user` : t`Unlinked`),
		},
		{
			key: "website",
			label: t`Website`,
			width: "8rem",
			hideable: true,
			render: (item) => (item.websiteUrl ? <bdi dir="ltr">{item.websiteUrl}</bdi> : ""),
			title: (item) => item.websiteUrl ?? undefined,
		},
		{
			key: "actions",
			label: t`Actions`,
			width: "3.5rem",
			align: "end",
			actions: true,
			render: (item) => (
				<RowActionsMenu label={t`Actions for ${item.displayName}`}>
					<DropdownMenu.Item
						icon={<Pencil className="size-4" aria-hidden="true" />}
						onClick={() => openEdit(item)}
					>
						{t`Edit`}
					</DropdownMenu.Item>
					<DropdownMenu.Separator />
					<DropdownMenu.Item
						variant="danger"
						icon={<Trash className="size-4" aria-hidden="true" />}
						aria-label={t`Delete byline ${item.displayName}`}
						onClick={() => setDeleteTarget(item)}
					>
						{t`Delete byline`}
					</DropdownMenu.Item>
				</RowActionsMenu>
			),
			title: () => undefined,
		},
	];

	return (
		<div className="space-y-6">
			<header className="flex flex-wrap items-center justify-between gap-4">
				<div className="space-y-1">
					<h1 className="text-2xl font-semibold leading-tight">{t`Bylines`}</h1>
					<p className="text-sm text-kumo-subtle">
						{t`Manage the people and teams credited on your content.`}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{isMultiLocale && i18n && activeLocale && (
						<LocaleSwitcher
							locales={i18n.locales}
							defaultLocale={i18n.defaultLocale}
							value={activeLocale}
							onChange={handleLocaleChange}
						/>
					)}
					<div className="flex items-center gap-2">
						<Button variant="primary" icon={<Plus aria-hidden="true" />} onClick={openCreate}>
							{t`New byline`}
						</Button>
						{canManageBylineSchema && (
							<DropdownMenu>
								<DropdownMenu.Trigger
									render={
										<Button
											type="button"
											variant="secondary"
											shape="square"
											icon={<DotsThree aria-hidden="true" />}
											aria-label={t`More actions for Bylines`}
										/>
									}
								/>
								<DropdownMenu.Content align="end">
									<DropdownMenu.Item
										icon={<BYLINE_SCHEMA_NAV_ITEM.icon className="size-4" aria-hidden="true" />}
										onClick={() => void navigate({ to: BYLINE_SCHEMA_NAV_ITEM.to })}
									>
										{t`Byline schema`}
									</DropdownMenu.Item>
								</DropdownMenu.Content>
							</DropdownMenu>
						)}
					</div>
				</div>
			</header>

			<PagedDataTable
				fill
				label={t`Bylines`}
				columns={columns}
				rows={items}
				rowKey={(item) => item.id}
				loading={isFetching}
				preferencesKey="bylines"
				onRowOpen={openEdit}
				openLabel={(item) => t`Edit ${item.displayName}`}
				pagination={pagination}
				empty={
					submittedSearch || guestFilter !== "all"
						? t`No matching bylines. Try a different search or filter.`
						: t`No bylines yet. Create a profile for someone credited on your content.`
				}
				toolbar={
					<>
						<TableToolbarSearch
							className="min-w-0 flex-1 sm:min-w-56"
							placeholder={t`Search bylines`}
							aria-label={t`Search bylines`}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
						/>
						<Select
							aria-label={t`Filter byline type`}
							value={guestFilter}
							onValueChange={(value) => setGuestFilter(value ?? "all")}
							items={{
								all: t`All bylines`,
								guest: t`Guest only`,
								linked: t`Non-guest`,
							}}
							className={`${FILTER_CONTROL_CLASS} w-full sm:w-44`}
						/>
					</>
				}
			/>

			<BylineFormDialog
				open={formOpen}
				onOpenChange={(open) => {
					if (!open && !deleteTarget) closeForm();
				}}
				bylineId={selectedId}
				byline={selected}
				onSubmit={saveByline}
				onSaved={handleBylineSaved}
				error={translateMutation.error}
				onDelete={setDeleteTarget}
				renderExtra={(byline) =>
					isMultiLocale && i18n ? (
						<div className="border-t border-kumo-line pt-5">
							<TranslationsPanel
								locales={i18n.locales}
								defaultLocale={i18n.defaultLocale}
								currentLocale={byline.locale}
								translations={translationsData?.items ?? []}
								onOpen={(summary) => {
									void navigate({
										to: "/bylines",
										search: { locale: summary.locale },
									});
									setSelectedId(summary.id);
								}}
								onCreate={(locale) => translateMutation.mutate(locale)}
								pendingLocale={pendingTranslationLocale}
							/>
						</div>
					) : null
				}
			/>

			<ConfirmDialog
				open={!!deleteTarget}
				role="alertdialog"
				onClose={() => {
					setDeleteTarget(null);
					deleteMutation.reset();
				}}
				title={t`Delete ${deleteTarget?.displayName ?? t`byline`}?`}
				description={t`This removes the byline profile. Content byline links are removed and lead pointers are cleared.`}
				confirmLabel={t`Delete byline`}
				pendingLabel={t`Deleting...`}
				isPending={deleteMutation.isPending}
				error={deleteMutation.error}
				onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
			/>
		</div>
	);
}
