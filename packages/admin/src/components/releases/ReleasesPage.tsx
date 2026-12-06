/**
 * Content releases: a paged list of the site's releases beside the selected
 * release, with its entries, what each would change, and Preview, Publish,
 * Schedule and Revert.
 *
 * The window doesn't scroll: the list and the panel scroll on their own.
 */

import { Banner, Button, Loader, Select } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Plus } from "@phosphor-icons/react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import * as React from "react";

import { fetchManifest } from "../../lib/api";
import { useCurrentUser } from "../../lib/api/current-user.js";
import {
	fetchReleases,
	RELEASES_QUERY_KEY,
	type ReleaseListStatus,
	type ReleaseSummary,
} from "../../lib/api/releases.js";
import { cn } from "../../lib/utils.js";
import { DataTable, RowMeta, RowTitleButton, tertiaryColumn } from "../DataTable.js";
import { getMutationError } from "../DialogError.js";
import { ListPaginationFooter } from "../ListPaginationFooter.js";
import { SiteContext } from "../multisite/SiteContext.js";
import { FILTER_CONTROL_CLASS } from "../TableToolbar.js";
import { ReleaseStatusBadge, useReleaseTiming } from "./release-display.js";
import { ReleaseFormDialog } from "./ReleaseFormDialog.js";
import { ReleasePanel } from "./ReleasePanel.js";

const PAGE_SIZES = [20, 50, 100];
const EDITOR_ROLE = 40;

export interface ReleasesSearch {
	status?: ReleaseListStatus;
	page?: number;
	perPage?: number;
	release?: string;
}

const LIST_STATUSES: readonly ReleaseListStatus[] = ["active", "published", "reverted", "all"];

export function parseReleasesSearch(search: Record<string, unknown>): ReleasesSearch {
	const status = LIST_STATUSES.find((value) => value === search.status);
	const page = Number(search.page);
	const perPage = Number(search.perPage);
	return {
		...(status && status !== "active" ? { status } : {}),
		...(Number.isSafeInteger(page) && page > 1 ? { page } : {}),
		...(PAGE_SIZES.includes(perPage) && perPage !== PAGE_SIZES[0] ? { perPage } : {}),
		...(typeof search.release === "string" && search.release.length <= 64
			? { release: search.release }
			: {}),
	};
}

export function ReleasesPage() {
	const { t } = useLingui();
	const search = useSearch({ from: "/_admin/releases" });
	const navigate = useNavigate({ from: "/releases" });
	const queryClient = useQueryClient();
	const { data: user } = useCurrentUser();
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const [formOpen, setFormOpen] = React.useState(false);

	const status = search.status ?? "active";
	const page = search.page ?? 1;
	const perPage = search.perPage ?? PAGE_SIZES[0]!;
	const canManage = (user?.role ?? 0) >= EDITOR_ROLE;
	const timing = useReleaseTiming();

	const list = useQuery({
		queryKey: [...RELEASES_QUERY_KEY, "list", status, page, perPage],
		queryFn: () => fetchReleases({ status, limit: perPage, offset: (page - 1) * perPage }),
		placeholderData: keepPreviousData,
	});

	const setSearch = (next: Partial<ReleasesSearch>) =>
		void navigate({
			search: (previous: ReleasesSearch) => parseReleasesSearch({ ...previous, ...next }),
		});

	const statusItems: Record<ReleaseListStatus, string> = {
		active: t`Open and scheduled`,
		published: t`Published`,
		reverted: t`Reverted`,
		all: t`All releases`,
	};

	const items: ReleaseSummary[] = list.data?.items ?? [];

	return (
		<div className="flex h-full min-h-0 flex-col">
			<header className="flex shrink-0 flex-col gap-3 border-b border-kumo-line px-6 py-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="min-w-0">
					<SiteContext className="mb-2" />
					<h1 className="text-2xl font-semibold leading-tight text-balance">{t`Releases`}</h1>
					<p className="mt-1 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
						{t`Group changes to several entries, preview the whole site with them, and publish them together now or at a set time.`}
					</p>
				</div>
				{canManage ? (
					<Button
						variant="primary"
						className="shrink-0"
						icon={<Plus aria-hidden="true" />}
						onClick={() => setFormOpen(true)}
					>
						{t`New release`}
					</Button>
				) : null}
			</header>
			{/* The filter sits above the list it filters, apart from the page's action. */}
			<div className="shrink-0 px-6 pt-4">
				<Select
					className={`${FILTER_CONTROL_CLASS} min-w-48`}
					aria-label={t`Show`}
					value={status}
					items={statusItems}
					onValueChange={(value) => {
						const next = LIST_STATUSES.find((option) => option === value);
						if (next) setSearch({ status: next, page: undefined });
					}}
				>
					{LIST_STATUSES.map((value) => (
						<Select.Option key={value} value={value}>
							{statusItems[value]}
						</Select.Option>
					))}
				</Select>
			</div>

			<div className="relative flex min-h-0 flex-1">
				<section
					aria-label={t`Releases`}
					className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-6 pt-4 pb-6"
				>
					<div className="flex min-h-full flex-col">
						{list.isLoading ? (
							<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
								<Loader size="sm" />
								<span>{t`Loading...`}</span>
							</div>
						) : list.error ? (
							<Banner
								variant="error"
								role="alert"
								title={t`Failed to load releases`}
								description={getMutationError(list.error) ?? undefined}
							/>
						) : items.length === 0 ? (
							<p className="rounded-xl border border-kumo-line bg-kumo-base px-4 py-8 text-center text-sm text-kumo-subtle">
								{status === "active"
									? t`No open releases. Create one, then add entries from the release or from each entry's editor.`
									: t`No releases to show.`}
							</p>
						) : (
							<DataTable>
								<thead>
									<tr>
										<th scope="col">{t`Release`}</th>
										<th scope="col" {...tertiaryColumn}>
											{t`Status`}
										</th>
										<th scope="col" {...tertiaryColumn}>
											{t`Entries`}
										</th>
										<th scope="col" {...tertiaryColumn}>
											{t`When`}
										</th>
									</tr>
								</thead>
								<tbody>
									{items.map((release) => (
										<tr
											key={release.id}
											aria-selected={search.release === release.id}
											className={cn(search.release === release.id && "bg-kumo-tint")}
										>
											<td className="min-w-40">
												<RowTitleButton
													type="button"
													onClick={() => setSearch({ release: release.id })}
												>
													<span dir="auto">{release.name}</span>
												</RowTitleButton>
												{release.description ? (
													<span className="block truncate text-xs text-kumo-subtle" dir="auto">
														{release.description}
													</span>
												) : null}
												<RowMeta priority="tertiary">
													<ReleaseStatusBadge status={release.status} />
													<span>
														{plural(release.entryCount, { one: "# entry", other: "# entries" })}
													</span>
													<span>{timing(release)}</span>
												</RowMeta>
											</td>
											<td {...tertiaryColumn}>
												<ReleaseStatusBadge status={release.status} />
											</td>
											<td className="text-sm tabular-nums" {...tertiaryColumn}>
												{release.entryCount}
											</td>
											<td className="text-sm" {...tertiaryColumn}>
												{timing(release)}
											</td>
										</tr>
									))}
								</tbody>
							</DataTable>
						)}
						{list.data && list.data.total > 0 ? (
							<ListPaginationFooter
								label={t`Releases pages`}
								pageSizes={PAGE_SIZES}
								pagination={{
									page,
									perPage,
									totalCount: list.data.total,
									isPending: list.isFetching,
									onPageChange: (next) => setSearch({ page: next }),
									onPageSizeChange: (next) => setSearch({ perPage: next, page: undefined }),
								}}
							/>
						) : null}
					</div>
				</section>

				{search.release ? (
					<aside
						aria-label={t`Release details`}
						className="absolute inset-0 z-20 flex min-h-0 flex-col overflow-y-auto border-kumo-line bg-kumo-base lg:static lg:w-[28rem] lg:shrink-0 lg:border-s"
					>
						<ReleasePanel
							releaseId={search.release}
							canManage={canManage}
							collections={manifest?.collections ?? {}}
							onClose={() => setSearch({ release: undefined })}
							onDeleted={() => setSearch({ release: undefined })}
						/>
					</aside>
				) : null}
			</div>

			<ReleaseFormDialog
				open={formOpen}
				onClose={() => setFormOpen(false)}
				onSaved={(release) => {
					void queryClient.invalidateQueries({ queryKey: RELEASES_QUERY_KEY });
					setSearch({ release: release.id, status: undefined, page: undefined });
				}}
			/>
		</div>
	);
}

export default ReleasesPage;
