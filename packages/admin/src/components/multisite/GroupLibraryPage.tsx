/**
 * The Group library: media every company's sites can pick from, with a
 * folder per company, brand kits, and the brand admins who look after it.
 */

import {
	Badge,
	Banner,
	Button,
	Checkbox,
	Input,
	Loader,
	Select,
	Switch,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { CaretLeft, CaretRight, UploadSimple, UserGear, X } from "@phosphor-icons/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	fetchGroupLibraryOverview,
	fetchGroupMedia,
	uploadGroupMedia,
	type BrandRole,
	type GroupLibraryOverview,
	type GroupMediaItem,
} from "../../lib/api/group-media.js";
import { retryUnlessTimeout, timeoutSignal } from "../../lib/api/query-timeout.js";
import { getMutationError } from "../DialogError.js";
import { LoadError } from "../LoadError.js";
import { BrandAdminsDialog } from "./BrandAdminsDialog.js";
import { BrandKitPanel } from "./BrandKitPanel.js";
import { useBrandRoleLabels } from "./group-library-labels.js";
import { GroupAssetPanel } from "./GroupAssetPanel.js";
import { GroupBulkEditDialog } from "./GroupBulkEditDialog.js";

const PAGE_SIZE = 25;
const ALL = "all";
const GROUP_FOLDER = "group";
const ANY = "__any";
const IN_BRAND_KIT = "any";

export const GROUP_LIBRARY_KEY = ["group-media"] as const;

type View = "assets" | "brand";

interface Filters {
	folder: string;
	q: string;
	tag: string;
	brandRole: string;
	expired: boolean;
}

export function GroupLibraryPage({ tabs }: { tabs?: React.ReactNode } = {}) {
	const { t } = useLingui();
	const overviewQuery = useQuery({
		queryKey: [...GROUP_LIBRARY_KEY, "overview"],
		queryFn: ({ signal }) => fetchGroupLibraryOverview({ signal: timeoutSignal(signal) }),
		retry: retryUnlessTimeout,
	});
	const title = tabs ? t`Media Library` : t`Group library`;
	const description = t`Media every company's sites can pick from: group imagery, logos and approved photography, kept once in the group's media storage.`;

	if (overviewQuery.isLoading) {
		return (
			<PageFrame title={title} description={description} tabs={tabs}>
				<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
					<Loader size="sm" />
					<span>{t`Loading...`}</span>
				</div>
			</PageFrame>
		);
	}
	const overview = overviewQuery.data;
	if (!overview) {
		return (
			<PageFrame title={title} description={description} tabs={tabs}>
				<LoadError
					title={t`Failed to load the Group library`}
					error={overviewQuery.error}
					onRetry={() => void overviewQuery.refetch()}
					retrying={overviewQuery.isFetching}
				/>
			</PageFrame>
		);
	}
	if (!overview.canManage) {
		return (
			<PageFrame title={title} description={description} tabs={tabs}>
				<Banner
					variant="default"
					title={t`Only Group admins and brand admins manage the Group library`}
					description={t`You can still use its media: choose Group library in the media picker of any image field.`}
				/>
			</PageFrame>
		);
	}
	return (
		<GroupLibraryManager overview={overview} title={title} description={description} tabs={tabs} />
	);
}

function PageFrame({
	title,
	description,
	actions,
	tabs,
	children,
}: {
	title: string;
	description: string;
	actions?: React.ReactNode;
	tabs?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<div className="flex h-full min-h-0 flex-col gap-4">
			<div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0">
					<h1 className="text-2xl font-semibold leading-tight text-balance">{title}</h1>
					<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{description}
					</p>
				</div>
				{actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
			</div>
			{tabs}
			{children}
		</div>
	);
}

function GroupLibraryManager({
	overview,
	title,
	description,
	tabs,
}: {
	overview: GroupLibraryOverview;
	title: string;
	description: string;
	tabs?: React.ReactNode;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const toast = useKumoToastManager();
	const roleLabels = useBrandRoleLabels();
	const fileInputRef = React.useRef<HTMLInputElement>(null);
	const [view, setView] = React.useState<View>("assets");
	const [filters, setFilters] = React.useState<Filters>({
		folder: ALL,
		q: "",
		tag: ANY,
		brandRole: ANY,
		expired: false,
	});
	const [search, setSearch] = React.useState("");
	const [cursors, setCursors] = React.useState<Array<string | undefined>>([undefined]);
	const [pageSize, setPageSize] = React.useState(PAGE_SIZE);
	const [openId, setOpenId] = React.useState<string | null>(null);
	const [selected, setSelected] = React.useState<Set<string>>(new Set());
	const [bulkOpen, setBulkOpen] = React.useState(false);
	const [adminsOpen, setAdminsOpen] = React.useState(false);

	React.useEffect(() => {
		const timer = window.setTimeout(() => {
			setFilters((current) =>
				current.q === search.trim() ? current : { ...current, q: search.trim() },
			);
		}, 250);
		return () => window.clearTimeout(timer);
	}, [search]);
	React.useEffect(() => {
		setCursors([undefined]);
		setSelected(new Set());
	}, [filters, pageSize]);

	const cursor = cursors.at(-1);
	const listQuery = useQuery({
		queryKey: [...GROUP_LIBRARY_KEY, "list", filters, cursor, pageSize],
		queryFn: () =>
			fetchGroupMedia({
				q: filters.q || undefined,
				folder: filters.folder === ALL ? undefined : filters.folder,
				tag: filters.tag === ANY ? undefined : filters.tag,
				brandRole: filters.brandRole === ANY ? undefined : (filters.brandRole as BrandRole | "any"),
				expired: filters.expired,
				cursor,
				limit: pageSize,
			}),
		placeholderData: keepPreviousData,
		enabled: view === "assets",
	});
	const items = listQuery.data?.items ?? [];
	const total = listQuery.data?.totalCount ?? 0;
	const pageIndex = cursors.length - 1;
	const firstRow = total === 0 ? 0 : pageIndex * pageSize + 1;
	const lastRow = Math.min(total, pageIndex * pageSize + items.length);
	const openItem = items.find((item) => item.id === openId) ?? null;
	const uploadFolder =
		filters.folder === ALL || filters.folder === GROUP_FOLDER ? null : filters.folder;

	const invalidate = () => queryClient.invalidateQueries({ queryKey: GROUP_LIBRARY_KEY });
	const upload = useMutation({
		mutationFn: async (files: File[]) => {
			for (const file of files) {
				// oxlint-disable-next-line no-await-in-loop -- one upload at a time keeps errors per file clear
				await uploadGroupMedia(file, { orgId: uploadFolder });
			}
			return files.length;
		},
		onSuccess: (count) => {
			void invalidate();
			toast.add({
				title: plural(count, { one: "# file added", other: "# files added" }),
				variant: "success",
			});
		},
		onError: (error) => {
			void invalidate();
			toast.add({
				title: t`Failed to add the file`,
				description: getMutationError(error) ?? undefined,
				variant: "error",
			});
		},
	});

	const folderItems: Array<{ id: string; label: string; count?: number }> = [
		{ id: ALL, label: t`All assets` },
		{ id: GROUP_FOLDER, label: t`Group-wide`, count: overview.groupAssetCount },
		...overview.orgs.map((org) => ({ id: org.id, label: org.name, count: org.assetCount })),
	];
	const selectedOrg = overview.orgs.find((org) => org.id === filters.folder) ?? null;
	const tagItems: Record<string, string> = { [ANY]: t`Any tag` };
	for (const tag of overview.tags) tagItems[tag] = tag;
	const roleItems: Record<string, string> = {
		[ANY]: t`Any use`,
		[IN_BRAND_KIT]: t`In a brand kit`,
		...roleLabels,
	};
	const allOnPageSelected = items.length > 0 && items.every((item) => selected.has(item.id));

	return (
		<PageFrame
			title={title}
			description={description}
			tabs={tabs}
			actions={
				<>
					{overview.isDeploymentAdmin && (
						<Button variant="secondary" icon={<UserGear />} onClick={() => setAdminsOpen(true)}>
							{t`Brand admins`}
						</Button>
					)}
					<Button
						icon={<UploadSimple />}
						disabled={!overview.configured || upload.isPending}
						loading={upload.isPending}
						onClick={() => fileInputRef.current?.click()}
					>
						{t`Add files`}
					</Button>
					<input
						ref={fileInputRef}
						type="file"
						multiple
						className="sr-only"
						tabIndex={-1}
						aria-hidden="true"
						accept="image/*,video/mp4,video/webm,application/pdf"
						onChange={(event) => {
							const files = [...(event.target.files ?? [])];
							event.target.value = "";
							if (files.length > 0) upload.mutate(files);
						}}
					/>
				</>
			}
		>
			{!overview.configured && (
				<Banner
					variant="alert"
					className="shrink-0"
					title={t`No Group library storage`}
					description={t`Name a storage for the Group library in multiSite.groupLibrary in the EmDash configuration to add files.`}
				/>
			)}
			<div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[13rem_minmax(0,1fr)]">
				<nav
					aria-label={t`Folders`}
					className="flex min-h-0 flex-row gap-1 overflow-x-auto md:flex-col md:overflow-y-auto"
				>
					{folderItems.map((folder) => {
						const active = filters.folder === folder.id;
						return (
							<button
								key={folder.id}
								type="button"
								aria-current={active ? "true" : undefined}
								onClick={() => {
									setFilters((current) => ({ ...current, folder: folder.id }));
									setOpenId(null);
									if (folder.id === ALL || folder.id === GROUP_FOLDER) setView("assets");
								}}
								className={`flex shrink-0 items-center justify-between gap-2 rounded-lg px-3 py-2 text-start text-sm ${active ? "bg-kumo-tint font-medium" : "hover:bg-kumo-tint/60"}`}
							>
								<span className="truncate">{folder.label}</span>
								{folder.count !== undefined && (
									<span className="text-kumo-subtle tabular-nums">{folder.count}</span>
								)}
							</button>
						);
					})}
				</nav>

				<div className="flex min-h-0 min-w-0 flex-col gap-3">
					{selectedOrg && (
						<div role="group" aria-label={t`View`} className="flex shrink-0 gap-2">
							<Button
								size="sm"
								variant={view === "assets" ? "primary" : "secondary"}
								aria-pressed={view === "assets"}
								onClick={() => setView("assets")}
							>
								{t`Assets`}
							</Button>
							<Button
								size="sm"
								variant={view === "brand" ? "primary" : "secondary"}
								aria-pressed={view === "brand"}
								onClick={() => setView("brand")}
							>
								{t`Brand kit`}
							</Button>
						</div>
					)}

					{view === "brand" && selectedOrg ? (
						<div className="min-h-0 flex-1 overflow-y-auto">
							<BrandKitPanel orgId={selectedOrg.id} />
						</div>
					) : (
						<>
							<div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] xl:items-end">
								<Input
									type="search"
									label={t`Search`}
									placeholder={t`Filename, alt text, credit, licence or tag`}
									value={search}
									onChange={(event) => setSearch(event.target.value)}
								/>
								<Select
									className="w-full min-w-0"
									label={t`Tag`}
									value={filters.tag}
									items={tagItems}
									onValueChange={(value) =>
										setFilters((current) => ({
											...current,
											tag: value === null ? ANY : String(value),
										}))
									}
								>
									{Object.entries(tagItems).map(([value, label]) => (
										<Select.Option key={value} value={value}>
											{label}
										</Select.Option>
									))}
								</Select>
								<Select
									className="w-full min-w-0"
									label={t`Use`}
									value={filters.brandRole}
									items={roleItems}
									onValueChange={(value) =>
										setFilters((current) => ({
											...current,
											brandRole: value === null ? ANY : String(value),
										}))
									}
								>
									{Object.entries(roleItems).map(([value, label]) => (
										<Select.Option key={value} value={value}>
											{label}
										</Select.Option>
									))}
								</Select>
								<Switch
									label={t`Expired licences`}
									checked={filters.expired}
									onCheckedChange={(checked) =>
										setFilters((current) => ({ ...current, expired: checked }))
									}
								/>
							</div>

							{selected.size > 0 && (
								<div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg bg-kumo-tint px-3 py-2 text-sm">
									<span>{plural(selected.size, { one: "# selected", other: "# selected" })}</span>
									<Button size="sm" onClick={() => setBulkOpen(true)}>
										{t`Edit selected`}
									</Button>
									<Button
										size="sm"
										variant="ghost"
										icon={<X />}
										onClick={() => setSelected(new Set())}
									>
										{t`Clear selection`}
									</Button>
								</div>
							)}

							<div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
								<div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
									<div className="min-h-0 flex-1 overflow-auto" data-testid="group-library-rows">
										<table className="w-full table-fixed text-sm">
											<caption className="sr-only">{t`Group library assets`}</caption>
											<thead className="sticky top-0 z-10 bg-kumo-base">
												<tr className="border-b border-kumo-line text-start text-kumo-subtle">
													<th scope="col" className="w-10 px-3 py-2">
														<Checkbox
															aria-label={t`Select every asset on this page`}
															checked={allOnPageSelected}
															onCheckedChange={(checked) =>
																setSelected(
																	checked ? new Set(items.map((item) => item.id)) : new Set(),
																)
															}
														/>
													</th>
													<th scope="col" className="w-16 px-2 py-2 text-start font-medium">
														<span className="sr-only">{t`Preview`}</span>
													</th>
													<th scope="col" className="px-2 py-2 text-start font-medium">
														{t`File`}
													</th>
													<th
														scope="col"
														className="hidden w-36 px-2 py-2 text-start font-medium sm:table-cell"
													>
														{t`Folder`}
													</th>
													<th
														scope="col"
														className="hidden w-40 px-2 py-2 text-start font-medium xl:table-cell"
													>
														{t`Licence`}
													</th>
												</tr>
											</thead>
											<tbody>
												{items.map((item) => (
													<AssetRow
														key={item.id}
														item={item}
														open={item.id === openId}
														checked={selected.has(item.id)}
														onCheck={(checked) =>
															setSelected((current) => {
																const next = new Set(current);
																if (checked) next.add(item.id);
																else next.delete(item.id);
																return next;
															})
														}
														onOpen={() => setOpenId(item.id)}
													/>
												))}
											</tbody>
										</table>
										{listQuery.isLoading ? (
											<div
												role="status"
												className="flex items-center gap-2 p-4 text-sm text-kumo-subtle"
											>
												<Loader size="sm" />
												<span>{t`Loading...`}</span>
											</div>
										) : listQuery.error ? (
											<div className="p-4">
												<Banner
													variant="error"
													role="alert"
													title={t`Failed to load the Group library`}
													description={getMutationError(listQuery.error) ?? undefined}
												/>
											</div>
										) : items.length === 0 ? (
											<p className="p-4 text-sm text-kumo-subtle">{t`No assets match.`}</p>
										) : null}
									</div>
									<div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-kumo-line px-3 py-2 text-sm">
										<span className="text-kumo-subtle tabular-nums">
											{t`${firstRow}–${lastRow} of ${total}`}
										</span>
										<div className="flex items-center gap-2">
											<Select
												aria-label={t`Rows per page`}
												value={String(pageSize)}
												items={{ "25": "25", "50": "50", "100": "100" }}
												onValueChange={(value) => setPageSize(Number(value ?? PAGE_SIZE))}
											>
												{["25", "50", "100"].map((value) => (
													<Select.Option key={value} value={value}>
														{value}
													</Select.Option>
												))}
											</Select>
											<Button
												size="sm"
												variant="secondary"
												shape="square"
												aria-label={t`Previous page`}
												icon={<CaretLeft className="rtl:-scale-x-100" />}
												disabled={pageIndex === 0}
												onClick={() => setCursors((current) => current.slice(0, -1))}
											/>
											<Button
												size="sm"
												variant="secondary"
												shape="square"
												aria-label={t`Next page`}
												icon={<CaretRight className="rtl:-scale-x-100" />}
												disabled={!listQuery.data?.nextCursor}
												onClick={() => {
													const next = listQuery.data?.nextCursor;
													if (next) setCursors((current) => [...current, next]);
												}}
											/>
										</div>
									</div>
								</div>

								{openItem ? (
									<aside
										aria-label={t`Asset details`}
										className="min-h-0 overflow-y-auto rounded-xl border border-kumo-line bg-kumo-base"
									>
										<GroupAssetPanel
											key={openItem.id}
											item={openItem}
											orgs={overview.orgs}
											configured={overview.configured}
											onClose={() => setOpenId(null)}
											onChanged={() => void invalidate()}
											onDeleted={() => {
												setOpenId(null);
												void invalidate();
											}}
										/>
									</aside>
								) : (
									<p className="hidden text-sm text-kumo-subtle lg:block">
										{t`Select an asset to edit its details, see where it's used, or replace it.`}
									</p>
								)}
							</div>
						</>
					)}
				</div>
			</div>

			<GroupBulkEditDialog
				open={bulkOpen}
				ids={[...selected]}
				orgs={overview.orgs}
				onClose={() => setBulkOpen(false)}
				onSaved={() => {
					setBulkOpen(false);
					setSelected(new Set());
					void invalidate();
				}}
			/>
			{overview.isDeploymentAdmin && (
				<BrandAdminsDialog
					open={adminsOpen}
					admins={overview.admins ?? []}
					onClose={() => setAdminsOpen(false)}
					onChanged={() => void invalidate()}
				/>
			)}
		</PageFrame>
	);
}

function AssetRow({
	item,
	open,
	checked,
	onCheck,
	onOpen,
}: {
	item: GroupMediaItem;
	open: boolean;
	checked: boolean;
	onCheck: (checked: boolean) => void;
	onOpen: () => void;
}) {
	const { t } = useLingui();
	const roleLabels = useBrandRoleLabels();
	const isImage = item.mimeType.startsWith("image/");
	return (
		<tr
			className={`cursor-pointer border-b border-kumo-line last:border-b-0 ${open ? "bg-kumo-tint" : "hover:bg-kumo-tint/50"}`}
			onClick={onOpen}
			data-testid="group-library-row"
		>
			<td className="px-3 py-2" onClick={(event) => event.stopPropagation()}>
				<Checkbox
					aria-label={t`Select ${item.filename}`}
					checked={checked}
					onCheckedChange={(value) => onCheck(Boolean(value))}
				/>
			</td>
			<td className="px-2 py-1.5">
				<div className="h-10 w-14 overflow-hidden rounded-md bg-kumo-tint">
					{isImage && (
						<img src={item.url} alt="" loading="lazy" className="h-full w-full object-cover" />
					)}
				</div>
			</td>
			<td className="min-w-0 px-2 py-2">
				<button
					type="button"
					className="block max-w-full truncate text-start font-medium hover:underline"
					onClick={(event) => {
						event.stopPropagation();
						onOpen();
					}}
					dir="auto"
				>
					{item.filename}
				</button>
				<div className="flex min-w-0 flex-wrap gap-1 pt-0.5">
					{item.brandRole && <Badge variant="secondary">{roleLabels[item.brandRole]}</Badge>}
					{item.tags.slice(0, 3).map((tag) => (
						<Badge key={tag} variant="outline">
							{tag}
						</Badge>
					))}
				</div>
			</td>
			<td className="hidden truncate px-2 py-2 text-kumo-subtle sm:table-cell">
				{item.orgName ?? t`Group-wide`}
			</td>
			<td className="hidden px-2 py-2 xl:table-cell">
				{item.expired ? (
					<Badge variant="warning">{t`Licence expired`}</Badge>
				) : (
					<span className="block truncate text-kumo-subtle">{item.licence ?? ""}</span>
				)}
			</td>
		</tr>
	);
}

export type { BrandRole };
