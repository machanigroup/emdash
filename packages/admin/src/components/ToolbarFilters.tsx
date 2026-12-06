import { Badge, Button, Dialog } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { Funnel, X } from "@phosphor-icons/react";
import * as React from "react";

/** A dialog that rises from the bottom of the screen, full width, as a phone's sheet does. */
const SHEET_CLASSES =
	"top-auto bottom-0 flex max-h-[85dvh] w-full max-w-full flex-col overflow-hidden rounded-b-none p-0 sm:top-auto sm:max-h-[85dvh]";

/**
 * Filters for a `PagedDataTable` toolbar. In a table at least 48rem wide they sit in the
 * toolbar's line; in a narrower one a Filter button, with the number of filters in use, opens
 * them in a sheet, one under another, so a phone's screen isn't taken up by filters.
 */
const BREAKPOINTS = {
	/** A table at least 48rem wide. */
	"3xl": { button: "@3xl:hidden", inline: "@3xl:contents" },
	/** A table at least 36rem wide, as Block Kit's filter rows use. */
	xl: { button: "@xl:hidden", inline: "@xl:contents" },
} as const;

export function ToolbarFilters({
	active,
	children,
	onClear,
	footer,
	sheetContent,
	breakpoint = "3xl",
}: {
	/** How many of the filters are set. */
	active: number;
	children: React.ReactNode;
	/** Clears every filter, offered in the sheet while any is set. */
	onClear?: () => void;
	/** Actions for the sheet's footer, such as Export, before Clear filters and Done. */
	footer?: React.ReactNode;
	/** What the open sheet shows, when it differs from the inline `children`. */
	sheetContent?: () => React.ReactNode;
	/** The table width from which the filters sit in the toolbar's line. */
	breakpoint?: keyof typeof BREAKPOINTS;
}) {
	const { t } = useLingui();
	const [open, setOpen] = React.useState(false);
	return (
		<>
			<Button
				variant="secondary"
				size="sm"
				className={BREAKPOINTS[breakpoint].button}
				icon={<Funnel aria-hidden="true" />}
				aria-haspopup="dialog"
				onClick={() => setOpen(true)}
			>
				{t`Filter`}
				{active > 0 && <Badge variant="primary">{active}</Badge>}
			</Button>
			<div
				className={`hidden min-w-0 flex-wrap items-center gap-2 ${BREAKPOINTS[breakpoint].inline}`}
			>
				{children}
			</div>
			<Dialog.Root open={open} onOpenChange={setOpen}>
				<Dialog className={SHEET_CLASSES} style={{ maxWidth: "none" }}>
					<div className="flex shrink-0 items-center justify-between gap-2 border-b border-kumo-line px-4 py-3">
						<Dialog.Title className="text-base font-semibold">{t`Filter`}</Dialog.Title>
						<Button
							variant="ghost"
							size="sm"
							shape="square"
							aria-label={t`Close`}
							onClick={() => setOpen(false)}
						>
							<X aria-hidden="true" size={16} />
						</Button>
					</div>
					<div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-4">
						{open && (sheetContent ? sheetContent() : children)}
					</div>
					<div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-kumo-line px-4 py-3 [&_button]:min-h-10">
						{footer && <div className="me-auto flex items-center gap-2">{footer}</div>}
						{onClear && active > 0 && (
							<Button variant="ghost" onClick={onClear}>
								{t`Clear filters`}
							</Button>
						)}
						<Button variant="primary" onClick={() => setOpen(false)}>
							{t`Done`}
						</Button>
					</div>
				</Dialog>
			</Dialog.Root>
		</>
	);
}
