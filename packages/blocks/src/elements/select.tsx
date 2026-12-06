import { Select } from "@cloudflare/kumo";
import { useCallback, useContext } from "react";

import { FormOwnerContext } from "../form-context.js";
import type { BlockInteraction, SelectElement } from "../types.js";

/**
 * Base UI treats `""` as no value and draws it as a dim placeholder, so an option such as
 * "Anyone" with the value `""` looked disabled. Such an option gets this value inside the
 * control and `""` again outside it.
 */
const EMPTY = "__emdash_select_empty__";

const toControl = (value: string) => (value === "" ? EMPTY : value);
const fromControl = (value: unknown) => (value === EMPTY ? "" : value);

export function SelectElementComponent({
	element,
	onAction,
	onChange,
}: {
	element: SelectElement;
	onAction: (interaction: BlockInteraction) => void;
	onChange?: (actionId: string, value: unknown) => void;
}) {
	const form = useContext(FormOwnerContext);
	const hasEmptyOption = element.options.some((opt) => opt.value === "");
	const handleValueChange = useCallback(
		(raw: unknown) => {
			const value = fromControl(raw);
			if (onChange) {
				onChange(element.action_id, value);
			} else {
				onAction({
					type: "block_action",
					action_id: element.action_id,
					value,
				});
			}
		},
		[onChange, onAction, element.action_id],
	);
	const options = hasEmptyOption
		? element.options.map((opt) => ({ ...opt, value: toControl(opt.value) }))
		: element.options;
	const initial = hasEmptyOption ? toControl(element.initial_value ?? "") : element.initial_value;

	return (
		<Select
			form={form}
			label={element.label}
			defaultValue={initial}
			onValueChange={handleValueChange}
			items={options}
			className="w-full min-w-0"
		>
			{options.map((opt) => (
				<Select.Option key={opt.value} value={opt.value}>
					{opt.label}
				</Select.Option>
			))}
		</Select>
	);
}
