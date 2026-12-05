/**
 * The people, besides Deployment Admins, who add to, edit and delete from the
 * Group library.
 */

import { Button, Input, LayerDialog } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Trash } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";

import { addBrandAdmin, removeBrandAdmin, type BrandAdmin } from "../../lib/api/group-media.js";
import { DialogError, getMutationError } from "../DialogError.js";

export function BrandAdminsDialog({
	open,
	admins: initialAdmins,
	onClose,
	onChanged,
}: {
	open: boolean;
	admins: BrandAdmin[];
	onClose: () => void;
	onChanged: () => void;
}) {
	const { t } = useLingui();
	const formId = React.useId();
	const [email, setEmail] = React.useState("");
	const [admins, setAdmins] = React.useState(initialAdmins);
	React.useEffect(() => {
		if (open) setAdmins(initialAdmins);
	}, [initialAdmins, open]);

	const add = useMutation({
		mutationFn: () => addBrandAdmin(email),
		onSuccess: (next) => {
			setAdmins(next);
			setEmail("");
			onChanged();
		},
	});
	const remove = useMutation({
		mutationFn: (userId: string) => removeBrandAdmin(userId),
		onSuccess: (next) => {
			setAdmins(next);
			onChanged();
		},
	});

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) onClose();
			}}
		>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{t`Brand admins`}</LayerDialog.Title>
				<LayerDialog.Description>
					{t`Brand admins add, edit, replace and delete Group library media and brand kits. Deployment Admins always can.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-4">
						{admins.length === 0 ? (
							<p className="text-sm text-kumo-subtle">{t`No brand admins yet.`}</p>
						) : (
							<ul className="grid divide-y divide-kumo-line rounded-lg border border-kumo-line">
								{admins.map((admin) => (
									<li
										key={admin.userId}
										className="flex items-center justify-between gap-2 px-3 py-2"
									>
										<div className="min-w-0">
											<p className="truncate text-sm font-medium">{admin.name ?? admin.email}</p>
											<p className="truncate text-sm text-kumo-subtle" dir="ltr">
												{admin.email}
											</p>
										</div>
										<Button
											size="sm"
											variant="ghost"
											shape="square"
											icon={<Trash className="text-kumo-danger" />}
											aria-label={t`Remove ${admin.email}`}
											disabled={remove.isPending}
											onClick={() => remove.mutate(admin.userId)}
										/>
									</li>
								))}
							</ul>
						)}
						<form
							id={formId}
							className="flex items-end gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (email.trim()) add.mutate();
							}}
						>
							<div className="min-w-0 flex-1">
								<Input
									type="email"
									dir="ltr"
									label={t`Email`}
									value={email}
									onChange={(event) => setEmail(event.target.value)}
								/>
							</div>
						</form>
						<DialogError message={getMutationError(add.error ?? remove.error)} />
					</div>
				</LayerDialog.Body>
				<LayerDialog.Actions dismissLabel={t`Done`}>
					<LayerDialog.Action type="submit" form={formId} loading={add.isPending}>
						{t`Add brand admin`}
					</LayerDialog.Action>
				</LayerDialog.Actions>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
