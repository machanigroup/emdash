import { Input, InputArea, LayerDialog } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
	createTask,
	TASKS_QUERY_KEY,
	updateTask,
	type TaskItem,
	type TaskPerson,
} from "../../lib/api/tasks.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { AssigneeField } from "./AssigneeField.js";

export interface TaskDialogEntry {
	collection: string;
	id: string;
	locale?: string | null;
	title: string;
}

/**
 * Creates a task, optionally about one entry, or edits `task`. Every value is
 * a form field: a title, a note, an assignee, and a due date.
 */
export function TaskDialog({
	open,
	onClose,
	task,
	entry,
	onSaved,
}: {
	open: boolean;
	onClose: () => void;
	/** The task to edit; a new task when left out. */
	task?: TaskItem | null;
	/** The entry a new task is about. */
	entry?: TaskDialogEntry | null;
	onSaved?: (task: TaskItem) => void;
}) {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const formId = React.useId();
	const [title, setTitle] = React.useState("");
	const [description, setDescription] = React.useState("");
	const [assignee, setAssignee] = React.useState<TaskPerson | null>(null);
	const [dueDate, setDueDate] = React.useState("");

	const mutation = useMutation({
		mutationFn: () => {
			const values = {
				title: title.trim(),
				description: description.trim() || null,
				assigneeId: assignee?.id ?? null,
				dueDate: dueDate || null,
			};
			if (task) return updateTask(task.id, values);
			return createTask({
				...values,
				entry: entry ? { collection: entry.collection, id: entry.id, locale: entry.locale } : null,
			});
		},
		onSuccess: (saved) => {
			void queryClient.invalidateQueries({ queryKey: TASKS_QUERY_KEY });
			void queryClient.invalidateQueries({ queryKey: ["for-me"] });
			onSaved?.(saved);
			onClose();
		},
	});

	React.useEffect(() => {
		if (!open) return;
		setTitle(task?.title ?? "");
		setDescription(task?.description ?? "");
		setAssignee(task?.assignee ?? null);
		setDueDate(task?.dueDate ?? "");
		mutation.reset();
		// oxlint-disable-next-line react-hooks/exhaustive-deps -- reset when the dialog opens
	}, [open]);

	const about = task?.entry ?? entry ?? null;

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(next) => !next && !mutation.isPending && onClose()}
		>
			<LayerDialog.Content>
				<LayerDialog.Title>{task ? t`Edit task` : t`New task`}</LayerDialog.Title>
				<LayerDialog.Body>
					<form
						id={formId}
						noValidate
						className="grid grid-cols-1 gap-4"
						onSubmit={(event) => {
							event.preventDefault();
							if (title.trim()) mutation.mutate();
						}}
					>
						{about && (
							<p className="text-sm text-kumo-subtle">
								{t`About`}{" "}
								<bdi className="font-medium text-kumo-default" dir="auto">
									{about.title}
								</bdi>
							</p>
						)}
						<Input
							label={t`Title`}
							value={title}
							required
							maxLength={200}
							placeholder={t`What needs doing`}
							onChange={(event) => setTitle(event.target.value)}
						/>
						<AssigneeField value={assignee} onChange={setAssignee} disabled={mutation.isPending} />
						<Input
							label={t`Due date`}
							type="date"
							value={dueDate}
							onChange={(event) => setDueDate(event.target.value)}
						/>
						<InputArea
							label={t`Note`}
							value={description}
							maxLength={5000}
							rows={3}
							placeholder={t`Anything the assignee should know`}
							onChange={(event) => setDescription(event.target.value)}
						/>
						<DialogError message={getMutationError(mutation.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action
						type="submit"
						form={formId}
						disabled={!title.trim() || mutation.isPending}
					>
						{mutation.isPending ? t`Saving...` : task ? t`Save` : t`Create task`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
