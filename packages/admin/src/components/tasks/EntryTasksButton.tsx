import { Button, Popover } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { CheckSquare, Plus } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchTasks, TASKS_QUERY_KEY } from "../../lib/api/tasks.js";
import { TaskDialog, type TaskDialogEntry } from "./TaskDialog.js";
import { TaskRow } from "./TaskRow.js";

const ENTRY_TASK_LIMIT = 20;

/**
 * The entry's open tasks beside Publish: how many there are, the list of them,
 * and a way to add one about this entry.
 */
export function EntryTasksButton({
	entry,
	canCreate,
}: {
	entry: TaskDialogEntry;
	canCreate: boolean;
}) {
	const { t } = useLingui();
	const [open, setOpen] = React.useState(false);
	const [adding, setAdding] = React.useState(false);
	const tasks = useQuery({
		queryKey: [...TASKS_QUERY_KEY, "entry", entry.collection, entry.id],
		queryFn: () =>
			fetchTasks({
				collection: entry.collection,
				entryId: entry.id,
				status: "open",
				limit: ENTRY_TASK_LIMIT,
			}),
		retry: false,
	});
	const count = tasks.data?.total ?? 0;
	const label = count > 0 ? plural(count, { one: "# open task", other: "# open tasks" }) : t`Tasks`;

	return (
		<>
			<Popover open={open} onOpenChange={setOpen}>
				<Popover.Trigger asChild>
					<Button
						variant="ghost"
						size="sm"
						type="button"
						className="gap-1 px-2 max-sm:w-full"
						aria-label={label}
						title={label}
						data-testid="entry-tasks-button"
					>
						<CheckSquare className="h-4 w-4" aria-hidden="true" />
						{count > 0 && <span className="tabular-nums">{count}</span>}
					</Button>
				</Popover.Trigger>
				<Popover.Content className="w-[min(24rem,calc(100vw-2rem))] p-0" align="end">
					<div className="flex items-center justify-between gap-2 border-b border-kumo-line px-4 py-2.5">
						<h2 className="text-sm font-semibold">{label}</h2>
						{canCreate && (
							<Button
								size="sm"
								variant="secondary"
								icon={<Plus className="size-3.5" aria-hidden="true" />}
								onClick={() => {
									setOpen(false);
									setAdding(true);
								}}
							>
								{t`Add task`}
							</Button>
						)}
					</div>
					<div className="max-h-80 overflow-y-auto">
						{tasks.isError ? (
							<p role="alert" className="px-4 py-3 text-sm text-kumo-danger">
								{tasks.error.message}
							</p>
						) : count === 0 ? (
							<p className="px-4 py-6 text-center text-sm text-kumo-subtle">
								{t`No open tasks on this entry.`}
							</p>
						) : (
							<ul className="divide-y divide-kumo-line">
								{tasks.data?.items.map((task) => (
									<TaskRow key={task.id} task={{ ...task, entry: null }} />
								))}
							</ul>
						)}
					</div>
				</Popover.Content>
			</Popover>
			<TaskDialog open={adding} onClose={() => setAdding(false)} entry={entry} />
		</>
	);
}
