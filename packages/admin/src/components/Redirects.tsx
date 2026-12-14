import {
	Badge,
	Button,
	DropdownMenu,
	Input,
	LayerDialog,
	Select,
	Switch,
	useKumoToastManager,
} from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { msg, plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
	Plus,
	ArrowsLeftRight,
	FileX,
	FolderSimple,
	Trash,
	Pencil,
	WarningCircle,
} from "@phosphor-icons/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { ApiResponseError } from "../lib/api/client.js";
import {
	createRedirect,
	deleteRedirect,
	fetch404Summary,
	fetchRedirects,
	updateRedirect,
} from "../lib/api/redirects.js";
import type {
	CreateRedirectInput,
	NotFoundSummary,
	Redirect,
	UpdateRedirectInput,
} from "../lib/api/redirects.js";
import {
	guardUnsavedInput,
	revealErrors,
	useSingleFlight,
	useTakenValue,
} from "../lib/dialog-form.js";
import { cursorQuery, useCursorPages, useListUrlState } from "../lib/list-url-state.js";
import { cn, formatDate } from "../lib/utils.js";
import { ArrowNext } from "./ArrowIcons.js";
import { ConfirmDialog } from "./ConfirmDialog.js";
import {
	DataTable,
	RowActionsMenu,
	RowMeta,
	secondaryColumn,
	tertiaryColumn,
} from "./DataTable.js";
import { DialogError, getMutationError } from "./DialogError.js";
import { PagedDataTable, type PagedColumn } from "./PagedDataTable.js";
import { PageHeader } from "./PageHeader.js";
import { FILTER_CONTROL_CLASS, TableToolbarSearch } from "./TableToolbar.js";

const REDIRECT_LIST_KEY = ["redirects", "list"] as const;

/**
 * Refetches the redirects after a change. The current page stays on screen while it reloads,
 * so keyboard focus stays where it was.
 */
function refreshRedirects(queryClient: QueryClient) {
	return queryClient.invalidateQueries({ queryKey: ["redirects"] });
}

// ---------------------------------------------------------------------------
// Redirect form dialog (create + edit)
// ---------------------------------------------------------------------------

type RedirectField = "source" | "destination";

/** Why the server would refuse a path that isn't empty. */
function pathProblem(path: string): MessageDescriptor | undefined {
	if (!path.startsWith("/") || path.startsWith("//")) {
		return msg`Enter a path that starts with a single /.`;
	}
	let decoded: string;
	try {
		decoded = decodeURIComponent(path);
	} catch {
		return msg`Fix the percent-encoding in the path.`;
	}
	if (decoded.split("/").includes("..")) return msg`Remove the .. segments from the path.`;
	return undefined;
}

function redirectProblems(
	source: string,
	destination: string,
	terminal: boolean,
): Partial<Record<RedirectField, MessageDescriptor>> {
	const problems: Partial<Record<RedirectField, MessageDescriptor>> = {};
	const sourceProblem = source ? pathProblem(source) : msg`Enter a source path.`;
	if (sourceProblem) problems.source = sourceProblem;
	if (terminal) return problems;
	const destinationProblem = destination
		? pathProblem(destination)
		: msg`Enter a destination path.`;
	if (destinationProblem) {
		problems.destination = destinationProblem;
	} else if (destination === source) {
		problems.destination = msg`Enter a destination different from the source.`;
	}
	return problems;
}

function RedirectFormDialog({
	open,
	onClose,
	redirect,
	defaultSource,
}: {
	open: boolean;
	onClose: () => void;
	/** Pass for edit mode */
	redirect?: Redirect;
	/** Pre-fill source for create mode (e.g. from 404 list) */
	defaultSource?: string;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const isEdit = !!redirect;
	const formId = useId();
	const formRef = useRef<HTMLFormElement>(null);

	const [initial] = useState(() => ({
		source: redirect?.source ?? defaultSource ?? "",
		destination: redirect?.destination ?? "",
		type: String(redirect?.type ?? 301),
		enabled: redirect?.enabled ?? true,
		groupName: redirect?.groupName ?? "",
	}));
	const [source, setSource] = useState(initial.source);
	const [destination, setDestination] = useState(initial.destination);
	const [type, setType] = useState(initial.type);
	const [enabled, setEnabled] = useState(initial.enabled);
	const [groupName, setGroupName] = useState(initial.groupName);
	const [submitted, setSubmitted] = useState(false);

	// Terminal statuses (410 Gone / 451) serve a status directly — no destination.
	const isTerminal = type === "410" || type === "451";
	const unsaved =
		source !== initial.source ||
		destination !== initial.destination ||
		type !== initial.type ||
		enabled !== initial.enabled ||
		groupName !== initial.groupName;

	const createMutation = useMutation({
		mutationFn: (input: CreateRedirectInput) => createRedirect(input),
		onSuccess: () => {
			void refreshRedirects(queryClient);
			onClose();
		},
	});

	const updateMutation = useMutation({
		mutationFn: (input: UpdateRedirectInput) => updateRedirect(redirect!.id, input),
		onSuccess: () => {
			void refreshRedirects(queryClient);
			onClose();
		},
	});

	const mutation = isEdit ? updateMutation : createMutation;

	const trimmedSource = source.trim();
	const trimmedDestination = destination.trim();
	const takenSource = useTakenValue(trimmedSource);
	const problems = redirectProblems(trimmedSource, trimmedDestination, isTerminal);
	if (takenSource.isTaken) {
		problems.source = msg`Another redirect already uses this source path. Enter a different one.`;
	}
	const errors: Partial<Record<RedirectField, string>> = {};
	if (submitted) {
		for (const [field, message] of Object.entries(problems)) {
			errors[field as RedirectField] = t(message);
		}
	}
	const saveError = mutation.error;
	const bannerError = getMutationError(takenSource.unlessTaken(saveError));

	const showErrors = (update?: () => void) => {
		revealErrors(formRef.current, () => {
			setSubmitted(true);
			update?.();
		});
	};

	const save = useSingleFlight((input: CreateRedirectInput) => {
		const onError = (error: Error) => {
			if (
				error instanceof ApiResponseError &&
				error.code === "CONFLICT" &&
				takenSource.stillHolds(input.source)
			) {
				showErrors(() => takenSource.take(input.source, error));
			}
		};
		return isEdit
			? updateMutation.mutateAsync(input, { onError })
			: createMutation.mutateAsync(input, { onError });
	});

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		if (mutation.isPending) return;
		if (Object.keys(problems).length > 0) {
			showErrors();
			return;
		}
		save({
			source: trimmedSource,
			destination: isTerminal ? "" : trimmedDestination,
			type: Number(type),
			enabled,
			groupName: groupName.trim() || null,
		});
	}

	return (
		<LayerDialog.Root
			open={open}
			{...guardUnsavedInput(unsaved, (nextOpen) => {
				if (!nextOpen && !mutation.isPending) onClose();
			})}
			dismissDisabled={mutation.isPending}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{isEdit ? t`Edit Redirect` : t`New Redirect`}</LayerDialog.Title>
				<LayerDialog.Description>
					{isEdit
						? t`Update this redirect rule.`
						: t`Use [param] or [...rest] in paths for pattern matching.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form ref={formRef} id={formId} noValidate onSubmit={handleSubmit} className="grid gap-5">
						<Input
							dir="ltr"
							label={t`Source path`}
							placeholder={t`/old-page or /blog/[slug]`}
							value={source}
							onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSource(e.target.value)}
							required
							error={errors.source}
							aria-invalid={errors.source ? true : undefined}
						/>

						{!isTerminal && (
							<Input
								dir="ltr"
								label={t`Destination path`}
								placeholder={t`/new-page or /articles/[slug]`}
								value={destination}
								onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
									setDestination(e.target.value)
								}
								required
								error={errors.destination}
								aria-invalid={errors.destination ? true : undefined}
							/>
						)}

						<div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2 sm:gap-4">
							<Select
								label={t`Status code`}
								className="w-full"
								value={type}
								onValueChange={(v) => setType(v ?? "301")}
								items={{
									"301": t`301 Permanent`,
									"302": t`302 Temporary`,
									"307": t`307 Temporary (Strict)`,
									"308": t`308 Permanent (Strict)`,
									"410": t`410 Content Deleted (Gone)`,
									"451": t`451 Unavailable for legal reasons`,
								}}
							/>

							<Input
								label={t`Group (optional)`}
								placeholder={t`e.g. import, blog`}
								value={groupName}
								onChange={(e: React.ChangeEvent<HTMLInputElement>) => setGroupName(e.target.value)}
							/>
						</div>

						<Switch label={t`Enabled`} checked={enabled} onCheckedChange={setEnabled} />

						<DialogError message={bannerError} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={mutation.isPending}>
						{mutation.isPending
							? isEdit
								? t`Saving...`
								: t`Creating...`
							: isEdit
								? t`Save`
								: t`Create`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}

// ---------------------------------------------------------------------------
// 404 Summary panel
// ---------------------------------------------------------------------------

function NotFoundPanel({
	items,
	onCreateRedirect,
	onMarkGone,
}: {
	items: NotFoundSummary[];
	onCreateRedirect: (path: string) => void;
	onMarkGone: (path: string) => void;
}) {
	const { t, i18n } = useLingui();
	const goneDescriptionId = useId();

	if (items.length === 0) {
		return (
			<p className="text-sm text-kumo-subtle py-4 text-center">{t`No 404 errors recorded yet.`}</p>
		);
	}

	const goneDescription = t`Mark as Gone (410) — tells search engines it was permanently deleted`;

	return (
		<>
			<span id={goneDescriptionId} hidden>
				{goneDescription}
			</span>
			<DataTable>
				<thead>
					<tr>
						<th scope="col">{t`Path`}</th>
						<th scope="col" className="text-end" {...secondaryColumn}>
							{t`Hits`}
						</th>
						<th scope="col" {...tertiaryColumn}>
							{t`Last seen`}
						</th>
						<th scope="col" className="w-0">
							<span className="sr-only">{t`Actions`}</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{items.map((item) => {
						const date = new Date(item.lastSeen);
						const lastSeen = Number.isNaN(date.getTime()) ? (
							item.lastSeen
						) : (
							<bdi>{formatDate(date, i18n.locale)}</bdi>
						);
						return (
							<tr key={item.path}>
								<td className="text-sm">
									<code dir="ltr" className="wrap-anywhere">
										{item.path}
									</code>
									<RowMeta>
										<span className="tabular-nums">
											{plural(item.count, { one: "# hit", other: "# hits" })}
										</span>
									</RowMeta>
									<RowMeta priority="tertiary">{lastSeen}</RowMeta>
								</td>
								<td className="text-end text-sm tabular-nums" {...secondaryColumn}>
									{i18n.number(item.count)}
								</td>
								<td className="text-sm whitespace-nowrap text-kumo-subtle" {...tertiaryColumn}>
									{lastSeen}
								</td>
								<td>
									<div className="flex items-center justify-end gap-1">
										<Button
											variant="ghost"
											size="sm"
											shape="square"
											title={t`Create redirect for this path`}
											aria-label={t`Create redirect for ${item.path}`}
											onClick={() => onCreateRedirect(item.path)}
										>
											<ArrowsLeftRight size={16} aria-hidden="true" />
										</Button>
										<Button
											variant="ghost"
											size="sm"
											title={goneDescription}
											aria-label={t`Mark ${item.path} as Gone (410)`}
											aria-describedby={goneDescriptionId}
											onClick={() => onMarkGone(item.path)}
										>
											410
										</Button>
									</div>
								</td>
							</tr>
						);
					})}
				</tbody>
			</DataTable>
		</>
	);
}

const BRACKETS = /[[\]]/g;

/**
 * The rule source that matches a logged 404 path and nothing else. Brackets in
 * a source are pattern placeholders, and sources are compared percent-decoded,
 * so encoding them keeps the rule an exact match.
 */
function literalSource(path: string): string {
	return path.replace(BRACKETS, encodeURIComponent);
}

// ---------------------------------------------------------------------------
// Main Redirects page
// ---------------------------------------------------------------------------

type TabKey = "redirects" | "404s";

interface RedirectFormTarget {
	/** Counts openings, so each one starts a new form. */
	visit: number;
	open: boolean;
	redirect?: Redirect;
	defaultSource?: string;
}

const FILTER_VALUES = new Set(["true", "false"]);

/** A yes or no filter from the URL, or undefined when it isn't set. */
function booleanFilter(value: string): boolean | undefined {
	return FILTER_VALUES.has(value) ? value === "true" : undefined;
}

export function Redirects() {
	const { t, i18n } = useLingui();
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const state = useListUrlState();
	const tab: TabKey = state.get("tab") === "404s" ? "404s" : "redirects";
	const setTab = (next: TabKey) =>
		state.set({ tab: next === "404s" ? next : null }, { push: true });
	const submittedSearch = state.get("q");
	const submittedGroup = state.get("group");
	const filterEnabled = FILTER_VALUES.has(state.get("enabled")) ? state.get("enabled") : "all";
	const filterAuto = FILTER_VALUES.has(state.get("auto")) ? state.get("auto") : "all";
	const setQuery = state.set;
	const [search, setSearch] = useState(submittedSearch);
	const [filterGroup, setFilterGroup] = useState(submittedGroup);

	// Typing waits a moment before it filters, and a page opened from a link shows its filters.
	useEffect(() => setSearch(submittedSearch), [submittedSearch]);
	useEffect(() => setFilterGroup(submittedGroup), [submittedGroup]);
	useEffect(() => {
		if (search === submittedSearch) return;
		const timer = setTimeout(setQuery, 300, { q: search, cursor: null });
		return () => clearTimeout(timer);
	}, [search, submittedSearch, setQuery]);
	useEffect(() => {
		if (filterGroup === submittedGroup) return;
		const timer = setTimeout(setQuery, 300, { group: filterGroup, cursor: null });
		return () => clearTimeout(timer);
	}, [filterGroup, submittedGroup, setQuery]);

	// Dialog state. The form keeps what it shows while it closes.
	const [form, setForm] = useState<RedirectFormTarget>({ visit: 0, open: false });
	const [deleteId, setDeleteId] = useState<string | null>(null);
	const openForm = (target: Pick<RedirectFormTarget, "redirect" | "defaultSource"> = {}) =>
		setForm((current) => ({ ...target, visit: current.visit + 1, open: true }));

	// Queries
	const enabledFilter = booleanFilter(filterEnabled);
	const autoFilter = booleanFilter(filterAuto);
	const groupFilter = submittedGroup.trim() || undefined;
	const hasFilters =
		!!submittedSearch || enabledFilter !== undefined || autoFilter !== undefined || !!groupFilter;

	const { cursor, limit } = cursorQuery(state);
	const redirectsQuery = useQuery({
		queryKey: [
			...REDIRECT_LIST_KEY,
			submittedSearch,
			enabledFilter,
			autoFilter,
			groupFilter,
			cursor,
			limit,
		],
		queryFn: () =>
			fetchRedirects({
				search: submittedSearch || undefined,
				group: groupFilter,
				enabled: enabledFilter,
				auto: autoFilter,
				cursor,
				limit,
			}),
		placeholderData: keepPreviousData,
		enabled: tab === "redirects",
	});
	const redirects = redirectsQuery.data?.items ?? [];
	const pagination = useCursorPages({
		state,
		listKey: `redirects|${submittedSearch}|${filterEnabled}|${filterAuto}|${groupFilter ?? ""}`,
		nextCursor: redirectsQuery.data?.nextCursor,
		shown: redirects.length,
	});

	const notFoundQuery = useQuery({
		queryKey: ["redirects", "404-summary"],
		queryFn: () => fetch404Summary(50),
		enabled: tab === "404s",
	});

	// Delete mutation. A redirect that is already gone counts as deleted.
	const deleteMutation = useMutation({
		mutationFn: async (id: string) => {
			try {
				await deleteRedirect(id);
				return true;
			} catch (error) {
				if (error instanceof ApiResponseError && error.code === "NOT_FOUND") return false;
				throw error;
			}
		},
		onSuccess: (deleted) => {
			void refreshRedirects(queryClient);
			setDeleteId(null);
			if (!deleted) {
				toastManager.add({ title: t`This redirect was already deleted.`, timeout: 3000 });
			}
		},
	});

	// Toggle enabled mutation
	const toggleMutation = useMutation({
		mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
			updateRedirect(id, { enabled }),
		onSettled: () => {
			void refreshRedirects(queryClient);
		},
	});

	// One-click "Gone": create a 410 rule (no destination) for a 404 path.
	const markGoneMutation = useMutation({
		mutationFn: (path: string) =>
			createRedirect({
				source: literalSource(path),
				destination: "",
				type: 410,
				enabled: true,
			}),
		onSuccess: () => {
			void refreshRedirects(queryClient);
		},
	});

	function handleCreateFrom404(path: string) {
		openForm({ defaultSource: literalSource(path) });
		setTab("redirects");
	}

	const loopRedirectIds = new Set(redirectsQuery.data?.loopRedirectIds ?? []);
	const searchPlaceholder = t`Search source or destination...`;

	const sourceCell = (redirect: Redirect) => (
		<span className="flex min-w-0 items-center gap-1.5">
			<code dir="ltr" className={cn("truncate", !redirect.enabled && "opacity-50")}>
				{redirect.source}
			</code>
			{loopRedirectIds.has(redirect.id) && (
				<WarningCircle
					size={16}
					weight="fill"
					className="shrink-0 text-kumo-warning"
					role="img"
					aria-label={t`Part of a redirect loop`}
				/>
			)}
			{redirect.auto && <Badge variant="outline">{t`auto`}</Badge>}
		</span>
	);
	const actionsCell = (redirect: Redirect) => (
		<span className="flex items-center justify-end gap-1">
			<Switch
				checked={redirect.enabled}
				onCheckedChange={(enabled) => toggleMutation.mutate({ id: redirect.id, enabled })}
				aria-label={
					redirect.enabled
						? t`Disable redirect ${redirect.source}`
						: t`Enable redirect ${redirect.source}`
				}
			/>
			<RowActionsMenu label={t`Actions for redirect ${redirect.source}`}>
				<DropdownMenu.Item
					icon={<Pencil className="size-4" aria-hidden="true" />}
					onClick={() => openForm({ redirect })}
				>
					{t`Edit`}
				</DropdownMenu.Item>
				<DropdownMenu.Separator />
				<DropdownMenu.Item
					variant="danger"
					icon={<Trash className="size-4" aria-hidden="true" />}
					aria-label={t`Delete redirect ${redirect.source}`}
					onClick={() => setDeleteId(redirect.id)}
				>
					{t`Delete`}
				</DropdownMenu.Item>
			</RowActionsMenu>
		</span>
	);

	const columns: PagedColumn<Redirect>[] = [
		{
			key: "source",
			label: t`Source`,
			render: sourceCell,
			title: (redirect) => redirect.source,
		},
		{
			key: "destination",
			label: t`Destination`,
			render: (redirect) =>
				redirect.destination ? (
					<code dir="ltr" className={cn(!redirect.enabled && "opacity-50")}>
						{redirect.destination}
					</code>
				) : null,
			title: (redirect) => redirect.destination || undefined,
		},
		{
			key: "group",
			label: t`Group`,
			width: "10rem",
			hideable: true,
			render: (redirect) => redirect.groupName ?? "",
			title: (redirect) => redirect.groupName ?? undefined,
		},
		{
			key: "code",
			label: t`Code`,
			width: "5rem",
			hideable: true,
			render: (redirect) => <Badge variant="secondary">{redirect.type}</Badge>,
			title: (redirect) => String(redirect.type),
		},
		{
			key: "hits",
			label: t`Hits`,
			width: "5.5rem",
			align: "end",
			hideable: true,
			render: (redirect) => <span className="tabular-nums">{i18n.number(redirect.hits)}</span>,
			title: (redirect) => i18n.number(redirect.hits),
		},
		{
			key: "actions",
			label: t`Status`,
			width: "7rem",
			align: "end",
			render: actionsCell,
			title: (redirect) => (redirect.enabled ? t`Enabled` : t`Disabled`),
		},
	];

	const card = (redirect: Redirect) => (
		<>
			<span className="flex min-w-0 items-center justify-between gap-2">
				<span className="min-w-0 font-medium text-kumo-default">{sourceCell(redirect)}</span>
				{actionsCell(redirect)}
			</span>
			{redirect.destination && (
				<span
					className={cn(
						"flex min-w-0 items-center gap-1.5 text-xs text-kumo-subtle",
						!redirect.enabled && "opacity-50",
					)}
				>
					<ArrowNext className="size-3 shrink-0" aria-hidden="true" />
					<code dir="ltr" className="truncate">
						{redirect.destination}
					</code>
				</span>
			)}
			<RowMeta>
				<Badge variant="secondary">{redirect.type}</Badge>
				<span className="tabular-nums">
					{plural(redirect.hits, { one: "# hit", other: "# hits" })}
				</span>
				{redirect.groupName && (
					<span className="flex min-w-0 items-center gap-1">
						<FolderSimple className="size-3 shrink-0" aria-hidden="true" />
						<bdi className="truncate">{redirect.groupName}</bdi>
					</span>
				)}
			</RowMeta>
		</>
	);

	return (
		<div className="space-y-6">
			<PageHeader
				title={t`Redirects`}
				description={t`Manage URL redirects and view 404 errors.`}
				value={tab}
				onValueChange={(value) => {
					if (value === "redirects" || value === "404s") setTab(value);
				}}
				actions={
					<Button variant="primary" icon={<Plus />} onClick={() => openForm()}>
						{t`New Redirect`}
					</Button>
				}
				tabs={[
					{
						value: "redirects",
						className: "flex-1 justify-center text-sm sm:flex-none",
						label: (
							<span className="flex items-center gap-1.5">
								<ArrowsLeftRight
									className="size-4 shrink-0"
									weight={tab === "redirects" ? "fill" : "regular"}
									aria-hidden="true"
								/>
								{t`Redirects`}
							</span>
						),
					},
					{
						value: "404s",
						className: "flex-1 justify-center text-sm sm:flex-none",
						label: (
							<span className="flex items-center gap-1.5">
								<FileX
									className="size-4 shrink-0"
									weight={tab === "404s" ? "fill" : "regular"}
									aria-hidden="true"
								/>
								{t`404 Errors`}
							</span>
						),
					},
				]}
			/>

			{/* Tab content */}
			{tab === "redirects" && (
				<>
					{/* Loop warning banner */}
					{loopRedirectIds.size > 0 && (
						<div
							role="alert"
							className="flex items-start gap-3 rounded-lg border border-kumo-warning/50 bg-kumo-warning-tint p-4"
						>
							<WarningCircle
								size={20}
								className="mt-0.5 shrink-0 text-kumo-warning"
								weight="fill"
								aria-hidden="true"
							/>
							<div>
								<p className="text-sm font-medium text-kumo-warning">{t`Redirect loop detected`}</p>
								<p className="mt-1 text-sm text-kumo-subtle">
									{plural(loopRedirectIds.size, {
										one: "# redirect is part of a loop.",
										other: "# redirects are part of a loop.",
									})}{" "}
									{t`Visitors hitting these paths will see an error.`}
								</p>
							</div>
						</div>
					)}

					<PagedDataTable
						fill
						label={t`Redirects`}
						columns={columns}
						rows={redirects}
						rowKey={(redirect) => redirect.id}
						loading={redirectsQuery.isFetching}
						preferencesKey="redirects"
						onRowOpen={(redirect) => openForm({ redirect })}
						openLabel={(redirect) => t`Edit redirect ${redirect.source}`}
						card={card}
						pagination={pagination}
						empty={
							hasFilters
								? t`No redirects match these filters. Try changing or clearing your filters.`
								: t`No redirects yet. Create redirect rules to manage URL changes.`
						}
						toolbar={
							<>
								<TableToolbarSearch
									className="min-w-0 flex-1 sm:min-w-56"
									placeholder={searchPlaceholder}
									aria-label={searchPlaceholder}
									value={search}
									onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
								/>
								<Input
									className={cn(FILTER_CONTROL_CLASS, "sm:w-44")}
									aria-label={t`Filter by group`}
									placeholder={t`Exact group name...`}
									value={filterGroup}
									onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
										setFilterGroup(e.target.value)
									}
								/>
								<Select
									className={cn(FILTER_CONTROL_CLASS, "sm:w-auto")}
									value={filterEnabled}
									onValueChange={(v) =>
										state.set({ enabled: v && v !== "all" ? v : null, cursor: null })
									}
									items={{ all: t`All statuses`, true: t`Enabled`, false: t`Disabled` }}
									aria-label={t`Filter by status`}
								/>
								<Select
									className={cn(FILTER_CONTROL_CLASS, "sm:w-auto")}
									value={filterAuto}
									onValueChange={(v) =>
										state.set({ auto: v && v !== "all" ? v : null, cursor: null })
									}
									items={{ all: t`All types`, false: t`Manual`, true: t`Auto (slug change)` }}
									aria-label={t`Filter by type`}
								/>
							</>
						}
					/>
				</>
			)}
			{tab === "404s" && (
				<NotFoundPanel
					items={notFoundQuery.data ?? []}
					onCreateRedirect={handleCreateFrom404}
					onMarkGone={(path) => markGoneMutation.mutate(path)}
				/>
			)}

			{/* Create and edit dialog */}
			<RedirectFormDialog
				key={form.visit}
				open={form.open}
				onClose={() => setForm((current) => ({ ...current, open: false }))}
				redirect={form.redirect}
				defaultSource={form.defaultSource}
			/>

			{/* Delete confirmation */}
			<ConfirmDialog
				open={!!deleteId}
				onClose={() => {
					setDeleteId(null);
					deleteMutation.reset();
				}}
				title={t`Delete Redirect?`}
				description={t`This redirect rule will be permanently removed.`}
				confirmLabel={t`Delete`}
				pendingLabel={t`Deleting...`}
				isPending={deleteMutation.isPending}
				error={deleteMutation.error}
				onConfirm={() => deleteId && deleteMutation.mutate(deleteId)}
			/>
		</div>
	);
}
