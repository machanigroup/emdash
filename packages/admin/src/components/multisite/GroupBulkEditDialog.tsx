/**
 * Applies the same changes to several Group library assets: tags, credit,
 * licence, folder, and the companies that may use them.
 */

import { Checkbox, Input, LayerDialog, Select, Switch } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";

import { bulkUpdateGroupMedia, type GroupMediaBulkUpdate } from "../../lib/api/group-media.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { parseTags } from "./group-library-labels.js";

const KEEP = "__keep";
const GROUP_WIDE = "__group";

export function GroupBulkEditDialog({
	open,
	ids,
	orgs,
	onClose,
	onSaved,
}: {
	open: boolean;
	ids: string[];
	orgs: Array<{ id: string; name: string }>;
	onClose: () => void;
	onSaved: () => void;
}) {
	const { t } = useLingui();
	const formId = React.useId();
	const [addTags, setAddTags] = React.useState("");
	const [removeTags, setRemoveTags] = React.useState("");
	const [photographer, setPhotographer] = React.useState("");
	const [credit, setCredit] = React.useState("");
	const [licence, setLicence] = React.useState("");
	const [licenceExpiresAt, setLicenceExpiresAt] = React.useState("");
	const [folder, setFolder] = React.useState(KEEP);
	const [changeCompanies, setChangeCompanies] = React.useState(false);
	const [allowedOrgIds, setAllowedOrgIds] = React.useState<string[]>([]);

	React.useEffect(() => {
		if (!open) return;
		setAddTags("");
		setRemoveTags("");
		setPhotographer("");
		setCredit("");
		setLicence("");
		setLicenceExpiresAt("");
		setFolder(KEEP);
		setChangeCompanies(false);
		setAllowedOrgIds([]);
	}, [open]);

	const save = useMutation({
		mutationFn: () => {
			const input: GroupMediaBulkUpdate = { ids };
			const added = parseTags(addTags);
			const removed = parseTags(removeTags);
			if (added.length > 0) input.addTags = added;
			if (removed.length > 0) input.removeTags = removed;
			if (photographer.trim()) input.photographer = photographer;
			if (credit.trim()) input.credit = credit;
			if (licence.trim()) input.licence = licence;
			if (licenceExpiresAt) input.licenceExpiresAt = licenceExpiresAt;
			if (folder !== KEEP) input.orgId = folder === GROUP_WIDE ? null : folder;
			if (changeCompanies) input.allowedOrgIds = allowedOrgIds;
			return bulkUpdateGroupMedia(input);
		},
		onSuccess: onSaved,
	});

	const folderItems: Record<string, string> = {
		[KEEP]: t`Keep each asset's folder`,
		[GROUP_WIDE]: t`Group-wide`,
	};
	for (const org of orgs) folderItems[org.id] = org.name;

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen && !save.isPending) onClose();
			}}
		>
			<LayerDialog.Content size="lg">
				<LayerDialog.Title>
					{plural(ids.length, { one: "Edit # asset", other: "Edit # assets" })}
				</LayerDialog.Title>
				<LayerDialog.Description>
					{t`Only the fields you fill in change. Everything else stays as it is on each asset.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<form
						id={formId}
						className="grid gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							save.mutate();
						}}
					>
						<Input
							label={t`Add tags`}
							description={t`Separate tags with commas.`}
							value={addTags}
							onChange={(event) => setAddTags(event.target.value)}
						/>
						<Input
							label={t`Remove tags`}
							description={t`Separate tags with commas.`}
							value={removeTags}
							onChange={(event) => setRemoveTags(event.target.value)}
						/>
						<Input
							label={t`Photographer`}
							value={photographer}
							onChange={(event) => setPhotographer(event.target.value)}
						/>
						<Input
							label={t`Credit`}
							value={credit}
							onChange={(event) => setCredit(event.target.value)}
						/>
						<Input
							label={t`Licence`}
							value={licence}
							onChange={(event) => setLicence(event.target.value)}
						/>
						<Input
							type="date"
							label={t`Licence ends`}
							value={licenceExpiresAt}
							onChange={(event) => setLicenceExpiresAt(event.target.value)}
						/>
						<Select
							className="w-full min-w-0"
							label={t`Folder`}
							value={folder}
							items={folderItems}
							onValueChange={(value) => setFolder(value === null ? KEEP : String(value))}
						>
							{Object.entries(folderItems).map(([value, label]) => (
								<Select.Option key={value} value={value}>
									{label}
								</Select.Option>
							))}
						</Select>
						<Switch
							label={t`Change which companies may use them`}
							checked={changeCompanies}
							onCheckedChange={setChangeCompanies}
						/>
						{changeCompanies && (
							<fieldset className="grid gap-2">
								<legend className="sr-only">{t`Companies that may use them`}</legend>
								<p className="text-sm text-kumo-subtle">
									{t`Leave all unticked to let every company use them.`}
								</p>
								{orgs.map((org) => (
									<Checkbox
										key={org.id}
										label={org.name}
										checked={allowedOrgIds.includes(org.id)}
										onCheckedChange={(checked) =>
											setAllowedOrgIds((current) =>
												checked ? [...current, org.id] : current.filter((id) => id !== org.id),
											)
										}
									/>
								))}
							</fieldset>
						)}
						<DialogError message={getMutationError(save.error)} />
					</form>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Cancel`}>
					<LayerDialog.Action type="submit" form={formId} disabled={save.isPending}>
						{save.isPending ? t`Saving...` : t`Apply`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
