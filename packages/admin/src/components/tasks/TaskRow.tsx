import { Badge, Button, Checkbox, DropdownMenu } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { DotsThree, PencilSimple, Trash } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import {
	deleteTask,
	siteAdminHref,
	TASKS_QUERY_KEY,
	updateTask,
	type ForMeSiteRef,
	type TaskItem,
} from "../../lib/api/tasks.js";
import { cn, formatDate } from "../../lib/utils.js";
import { ConfirmDialog } from "../ConfirmDialog.js";
import { UserAvatar } from "../UserAvatar.js";
import { TaskDialog } from "./TaskDialog.js";

/** A due date shown as a date, with "Overdue" when it has passed. */
export function TaskDue({ task }: { task: Pick<TaskItem, "dueDate" | "overdue" | "status"> }) {
	const { t, i18n } = useLingui();
	if (!task.dueDate) return null;
	const date = formatDate(`${task.dueDate}T12:00:00`, i18n.locale, { dateStyle: "medium" });
	if (task.overdue && task.status === "open") {
		return <Badge variant="error">{t`Overdue, due ${date}`}</Badge>;
	}
	return <span className="whitespace-nowrap">{t`Due ${date}`}</span>;
}

/**
 * One task: a checkbox that closes or reopens it, its title, the entry it is
 * about, who it is for and when it is due, and a menu to edit or delete it.
 * On the shared admin, `site` names the site it belongs to; items on another
 * site than the selected one open by switching to it.
 */
export function TaskRow({
	task,
	site,
	currentSiteId,
	showAssignee = true,
	highlighted = false,
}: {
	task: TaskItem;
	site?: ForMeSiteRef | null;
	currentSiteId?: string | null;
	showAssignee?: boolean;
	/** Marks the task a link pointed to. */
	highlighted?: boolean;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const [editing, setEditing] = React.useState(false);
	const [deleting, setDeleting] = React.useState(false);
	const otherSite = site && site.id !== currentSiteId ? site : null;
	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
		void queryClient.invalidateQueries({ queryKey: ["for-me"] });
	};
	const toggle = useMutation({
		mutationFn: (done: boolean) => updateTask(task.id, { status: done ? "done" : "open" }),
		onSuccess: invalidate,
	});
	const remove = useMutation({
		mutationFn: () => deleteTask(task.id),
		onSuccess: () => {
			setDeleting(false);
			invalidate();
		},
	});
	const done = task.status === "done";
	const assignee = task.assignee?.name?.trim() || (task.assignee ? t`Unnamed person` : null);
	const entry = task.entry;
	const entryPath = entry
		? `/content/${encodeURIComponent(entry.collection)}/${encodeURIComponent(entry.id)}`
		: null;

	return (
		<li
			data-testid="task-row"
			data-task-id={task.id}
			className={cn("flex items-start gap-3 px-4 py-3", highlighted && "bg-kumo-tint")}
			aria-busy={toggle.isPending || undefined}
		>
			<span className="pt-0.5">
				<Checkbox
					checked={done}
					disabled={!task.can.edit || toggle.isPending || Boolean(otherSite)}
					onCheckedChange={(checked) => toggle.mutate(checked === true)}
					aria-label={done ? t`Reopen ${task.title}` : t`Mark ${task.title} done`}
				/>
			</span>
			<span className="grid min-w-0 flex-1 gap-1">
				<span
					dir="auto"
					className={cn("font-medium wrap-anywhere", done && "text-kumo-subtle line-through")}
				>
					{task.title}
				</span>
				{task.description && (
					<span dir="auto" className="line-clamp-2 text-sm text-kumo-subtle wrap-anywhere">
						{task.description}
					</span>
				)}
				<span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-kumo-subtle">
					{otherSite && <span className="font-medium text-kumo-default">{otherSite.name}</span>}
					{entry &&
						entryPath &&
						(otherSite ? (
							<a href={siteAdminHref(entryPath, otherSite.id)} className="truncate underline">
								<bdi dir="auto">{entry.title}</bdi>
							</a>
						) : (
							<Link
								to="/content/$collection/$id"
								params={{ collection: entry.collection, id: entry.id }}
								search={entry.locale ? { locale: entry.locale } : {}}
								className="truncate underline"
							>
								<bdi dir="auto">{entry.title}</bdi>
							</Link>
						))}
					{showAssignee && (
						<span className="flex items-center gap-1">
							{task.assignee && <UserAvatar user={task.assignee} size={14} />}
							{assignee ? <bdi dir="auto">{assignee}</bdi> : t`Unassigned`}
						</span>
					)}
					<TaskDue task={task} />
				</span>
				{toggle.error && (
					<span role="alert" className="text-xs text-kumo-danger">
						{toggle.error.message}
					</span>
				)}
			</span>
			{!otherSite && (task.can.edit || task.can.delete) && (
				<DropdownMenu>
					<DropdownMenu.Trigger
						render={
							<Button
								variant="ghost"
								shape="square"
								size="sm"
								aria-label={t`Actions for ${task.title}`}
							>
								<DotsThree className="size-4" aria-hidden="true" />
							</Button>
						}
					/>
					<DropdownMenu.Content align="end">
						{task.can.edit && (
							<DropdownMenu.Item
								icon={<PencilSimple className="size-4" aria-hidden="true" />}
								onClick={() => setEditing(true)}
							>
								{t`Edit`}
							</DropdownMenu.Item>
						)}
						{task.can.delete && (
							<DropdownMenu.Item
								variant="danger"
								icon={<Trash className="size-4" aria-hidden="true" />}
								onClick={() => setDeleting(true)}
							>
								{t`Delete`}
							</DropdownMenu.Item>
						)}
					</DropdownMenu.Content>
				</DropdownMenu>
			)}
			<TaskDialog open={editing} onClose={() => setEditing(false)} task={task} />
			<ConfirmDialog
				open={deleting}
				onClose={() => setDeleting(false)}
				title={t`Delete task?`}
				description={t`"${task.title}" will be deleted for everyone.`}
				confirmLabel={t`Delete`}
				pendingLabel={t`Deleting...`}
				isPending={remove.isPending}
				error={remove.error}
				onConfirm={() => remove.mutate()}
			/>
		</li>
	);
}
