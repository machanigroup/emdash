import { Badge, LayerCard, SkeletonLine } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { fetchTaskSummary, TASKS_QUERY_KEY } from "../../lib/api/tasks.js";
import { cn } from "../../lib/utils.js";
import { ArrowNext } from "../ArrowIcons";
import { UserAvatar } from "../UserAvatar.js";
import {
	DASHBOARD_CARD_BODY_CLASSES,
	DASHBOARD_CARD_CLASSES,
	dashboardCardBodyProps,
} from "./DashboardCard.js";

const PEOPLE_SHOWN = 8;

/** Open tasks on the site by person, and how many are overdue. */
export function TasksCard() {
	const { t, i18n } = useLingui();
	const summary = useQuery({
		queryKey: [...TASKS_QUERY_KEY, "summary"],
		queryFn: fetchTaskSummary,
		retry: false,
	});
	const data = summary.data;

	return (
		<LayerCard className={cn("min-w-0", DASHBOARD_CARD_CLASSES)} data-testid="dashboard-tasks">
			<LayerCard.Secondary className="flex min-w-0 items-center justify-between gap-3">
				<h2 className="min-w-0 truncate">{t`Open tasks`}</h2>
				<Link
					to="/for-me"
					className="inline-flex shrink-0 items-center gap-1 text-sm font-normal text-kumo-brand hover:underline"
				>
					{t`For me`}
					<ArrowNext aria-hidden="true" className="size-3.5" />
				</Link>
			</LayerCard.Secondary>
			<LayerCard.Primary
				className={cn("gap-0 p-0", DASHBOARD_CARD_BODY_CLASSES)}
				{...dashboardCardBodyProps({ "aria-label": t`Open tasks` })}
			>
				{summary.isLoading ? (
					<div className="space-y-3 p-4" aria-hidden="true">
						<SkeletonLine blockHeight={20} minWidth={55} maxWidth={95} />
						<SkeletonLine blockHeight={20} minWidth={55} maxWidth={95} />
					</div>
				) : summary.isError || !data ? (
					<p className="px-4 py-4 text-sm text-kumo-subtle">{t`Tasks couldn't be loaded.`}</p>
				) : data.open === 0 ? (
					<div className="px-4 py-4 text-sm leading-5">
						<p className="font-medium">{t`No open tasks`}</p>
						<p className="mt-1 text-kumo-subtle">
							{t`Assign work with New task in the header, or Add task on an entry.`}
						</p>
					</div>
				) : (
					<>
						<p className="flex flex-wrap items-center gap-2 px-4 pt-3 pb-2 text-sm">
							<span className="font-medium tabular-nums">
								{plural(data.open, { one: "# open task", other: "# open tasks" })}
							</span>
							{data.overdue > 0 && (
								<Badge variant="error" className="tabular-nums">
									{plural(data.overdue, { one: "# overdue", other: "# overdue" })}
								</Badge>
							)}
						</p>
						<ul className="max-h-64 divide-y divide-kumo-line overflow-y-auto border-t border-kumo-line">
							{data.byAssignee.slice(0, PEOPLE_SHOWN).map((row) => (
								<li
									key={row.person?.id ?? "unassigned"}
									className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm"
								>
									<span className="flex min-w-0 items-center gap-2">
										{row.person && <UserAvatar user={row.person} size={20} />}
										<bdi className="truncate" dir="auto">
											{row.person ? row.person.name?.trim() || t`Unnamed person` : t`Unassigned`}
										</bdi>
									</span>
									<span className="flex shrink-0 items-center gap-2 tabular-nums">
										{row.overdue > 0 && (
											<Badge variant="error">{t`${i18n.number(row.overdue)} overdue`}</Badge>
										)}
										<span className="text-kumo-subtle">{i18n.number(row.open)}</span>
									</span>
								</li>
							))}
						</ul>
					</>
				)}
			</LayerCard.Primary>
		</LayerCard>
	);
}
