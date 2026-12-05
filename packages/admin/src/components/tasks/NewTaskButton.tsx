import { Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Plus } from "@phosphor-icons/react";
import * as React from "react";

import { TaskDialog } from "./TaskDialog.js";

/** The header's New task button: assigns work from any screen. */
export function NewTaskButton() {
	const { t } = useLingui();
	const [open, setOpen] = React.useState(false);
	return (
		<>
			<Button
				variant="ghost"
				size="sm"
				aria-label={t`New task`}
				title={t`New task`}
				onClick={() => setOpen(true)}
				className="hidden sm:inline-flex"
				data-testid="new-task-button"
			>
				<Plus className="h-4 w-4 sm:me-1" aria-hidden="true" />
				<span className="hidden lg:inline">{t`New task`}</span>
			</Button>
			<TaskDialog open={open} onClose={() => setOpen(false)} />
		</>
	);
}
