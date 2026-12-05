/**
 * Create or edit a content release: its name, what it is for, and when it
 * should go out.
 */

import { Input, InputArea, LayerDialog, Select } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";

import {
	createRelease,
	updateRelease,
	type Release,
	type ReleaseInput,
	type ReleaseType,
} from "../../lib/api/releases.js";
import { guardUnsavedInput } from "../../lib/dialog-form.js";
import { formatPublishingInstantWithZone } from "../../lib/publishing-datetime.js";
import { DialogError, getMutationError } from "../DialogError.js";

const NAME_MAX_LENGTH = 120;
const DESCRIPTION_MAX_LENGTH = 2000;

export interface ReleaseFormDialogProps {
	open: boolean;
	/** The release to edit; a new one is created when absent. */
	release?: Release | null;
	onClose: () => void;
	onSaved: (release: Release) => void;
}

export function ReleaseFormDialog({ open, release, onClose, onSaved }: ReleaseFormDialogProps) {
	const { t, i18n } = useLingui();
	const formId = React.useId();
	const [name, setName] = React.useState("");
	const [description, setDescription] = React.useState("");
	const [type, setType] = React.useState<ReleaseType>("asap");
	const [submitted, setSubmitted] = React.useState(false);

	React.useEffect(() => {
		if (!open) return;
		setName(release?.name ?? "");
		setDescription(release?.description ?? "");
		setType(release?.type ?? "asap");
		setSubmitted(false);
	}, [open, release]);

	const save = useMutation({
		mutationFn: (input: ReleaseInput) =>
			release ? updateRelease(release.id, input) : createRelease(input),
		onSuccess: (saved) => {
			onSaved(saved);
			onClose();
		},
	});
	React.useEffect(() => {
		if (open) save.reset();
	}, [open]);

	const typeItems: Record<string, string> = {
		asap: t`As soon as it's ready`,
		undecided: t`Undecided`,
		...(release?.type === "scheduled" && release.scheduledAt
			? {
					scheduled: t`At ${formatPublishingInstantWithZone(release.scheduledAt, i18n.locale)}`,
				}
			: {}),
	};
	const nameError = submitted && !name.trim() ? t`Enter a name for the release.` : undefined;
	const unsaved =
		name !== (release?.name ?? "") ||
		description !== (release?.description ?? "") ||
		type !== (release?.type ?? "asap");

	const submit = (event: React.FormEvent) => {
		event.preventDefault();
		setSubmitted(true);
		if (!name.trim() || save.isPending) return;
		save.mutate({
			name: name.trim(),
			description: description.trim() || null,
			type,
			scheduledAt: type === "scheduled" ? (release?.scheduledAt ?? null) : null,
		});
	};

	return (
		<LayerDialog.Root
			open={open}
			{...guardUnsavedInput(unsaved, (next) => {
				if (!next && !save.isPending) onClose();
			})}
			dismissDisabled={save.isPending}
		>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{release ? t`Edit release` : t`New release`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`A release groups changes to several entries so they can be previewed and published together.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form id={formId} onSubmit={submit} noValidate className="grid gap-5">
						<Input
							label={t`Name`}
							placeholder={t`For example, Diwali offer`}
							value={name}
							maxLength={NAME_MAX_LENGTH}
							onChange={(event) => setName(event.target.value)}
							error={nameError}
							aria-invalid={nameError ? true : undefined}
							required
							autoFocus
							disabled={save.isPending}
						/>
						<InputArea
							label={t`Description`}
							description={t`Optional. What the release is for, so others know what to check.`}
							value={description}
							rows={3}
							maxLength={DESCRIPTION_MAX_LENGTH}
							onChange={(event) => setDescription(event.target.value)}
							disabled={save.isPending}
						/>
						<Select
							className="w-full"
							label={t`When`}
							description={t`To publish at a set time, schedule the release once its entries are ready.`}
							value={type}
							items={typeItems}
							onValueChange={(value) => {
								if (value === "asap" || value === "undecided" || value === "scheduled") {
									setType(value);
								}
							}}
							disabled={save.isPending}
						>
							{Object.entries(typeItems).map(([value, label]) => (
								<Select.Option key={value} value={value}>
									{label}
								</Select.Option>
							))}
						</Select>
						<DialogError message={getMutationError(save.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={save.isPending}>
						{save.isPending ? t`Saving...` : release ? t`Save` : t`Create release`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
