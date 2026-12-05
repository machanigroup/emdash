import { Combobox, inputVariants } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { CaretDown } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { searchAssignees, type TaskPerson } from "../../lib/api/tasks.js";
import { UserAvatar } from "../UserAvatar.js";

const SEARCH_DELAY_MS = 200;

function useDebounced<T>(value: T, delay: number): T {
	const [debounced, setDebounced] = React.useState(value);
	React.useEffect(() => {
		const timer = setTimeout(setDebounced, delay, value);
		return () => clearTimeout(timer);
	}, [value, delay]);
	return debounced;
}

/** Picks who a task is for from the people who can work on this site's content. */
export function AssigneeField({
	value,
	onChange,
	disabled,
}: {
	value: TaskPerson | null;
	onChange: (person: TaskPerson | null) => void;
	disabled?: boolean;
}) {
	const { t } = useLingui();
	const [open, setOpen] = React.useState(false);
	const [search, setSearch] = React.useState("");
	const query = useDebounced(search, SEARCH_DELAY_MS);
	const people = useQuery({
		queryKey: ["tasks", "assignees", query],
		queryFn: () => searchAssignees(query),
		enabled: open,
		staleTime: 30_000,
	});
	const items = React.useMemo(() => {
		const found = people.data ?? [];
		return value && !found.some((person) => person.id === value.id) ? [value, ...found] : found;
	}, [people.data, value]);
	const name = (person: TaskPerson) => person.name?.trim() || t`Unnamed person`;

	return (
		<Combobox<TaskPerson>
			label={t`Assignee`}
			items={items}
			filter={null}
			value={value}
			inputValue={search}
			isItemEqualToValue={(item, selected) => item.id === selected.id}
			itemToStringLabel={name}
			itemToStringValue={(person) => person.id}
			disabled={disabled}
			onOpenChange={(next) => {
				setOpen(next);
				if (!next) setSearch("");
			}}
			onInputValueChange={(next, details) => {
				if (
					details.reason === "input-change" ||
					details.reason === "input-clear" ||
					details.reason === "clear-press"
				) {
					setSearch(next);
				}
			}}
			onValueChange={(person) => onChange(person ?? null)}
		>
			<Combobox.Trigger
				aria-label={t`Assignee`}
				className={`${inputVariants()} relative flex w-full items-center pe-8 text-start`}
			>
				<Combobox.Value>
					{(person: TaskPerson | null) =>
						person ? (
							<span className="flex min-w-0 items-center gap-2">
								<UserAvatar user={person} size={18} />
								<bdi className="truncate" dir="auto">
									{name(person)}
								</bdi>
							</span>
						) : (
							<span className="text-kumo-subtle">{t`Nobody yet`}</span>
						)
					}
				</Combobox.Value>
				<Combobox.Icon className="absolute end-2 top-1/2 flex -translate-y-1/2 items-center text-kumo-subtle">
					<CaretDown className="h-4 w-4" aria-hidden="true" />
				</Combobox.Icon>
			</Combobox.Trigger>
			<Combobox.Content>
				<Combobox.Input aria-label={t`Search people`} placeholder={t`Search people`} />
				<div
					className={people.isFetching ? "p-2 text-sm text-kumo-subtle" : "sr-only"}
					role="status"
				>
					{people.isFetching ? t`Loading people...` : ""}
				</div>
				<Combobox.Empty>{t`No one found`}</Combobox.Empty>
				<Combobox.List style={{ maxHeight: "14rem" }}>
					{(person: TaskPerson) => (
						<Combobox.Item key={person.id} value={person}>
							<span className="flex min-w-0 items-center gap-2">
								<UserAvatar user={person} size={18} />
								<bdi className="truncate" dir="auto">
									{name(person)}
								</bdi>
							</span>
						</Combobox.Item>
					)}
				</Combobox.List>
			</Combobox.Content>
		</Combobox>
	);
}
