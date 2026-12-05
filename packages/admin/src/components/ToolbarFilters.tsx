import { Badge, Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Funnel } from "@phosphor-icons/react";
import * as React from "react";

import { cn } from "../lib/utils.js";

/**
 * Filters for a `PagedDataTable` toolbar. In a table at least 48rem wide they sit in the
 * toolbar's line; in a narrower one a Filters button, with the number of filters in use,
 * shows and hides them, so a phone's screen isn't taken up by filters.
 */
export function ToolbarFilters({
	active,
	children,
}: {
	/** How many of the filters are set. */
	active: number;
	children: React.ReactNode;
}) {
	const { t } = useLingui();
	const [open, setOpen] = React.useState(false);
	const id = React.useId();
	return (
		<>
			<Button
				variant="secondary"
				size="sm"
				className="@3xl:hidden"
				icon={<Funnel aria-hidden="true" />}
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen((value) => !value)}
			>
				{t`Filters`}
				{active > 0 && <Badge variant="primary">{active}</Badge>}
			</Button>
			<div
				id={id}
				className={cn(
					"min-w-0 flex-wrap items-center gap-2 @3xl:contents",
					open ? "flex basis-full" : "hidden",
				)}
			>
				{children}
			</div>
		</>
	);
}
