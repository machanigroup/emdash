import { Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { X } from "@phosphor-icons/react";
import * as React from "react";

/**
 * A row's details beside the page: a panel at the end edge of the screen, full screen on
 * phones. Escape and the close button call `onClose`. Focus moves into the panel when it
 * opens and back to where it was when it closes.
 */
export function DetailsPanel({
	title,
	onClose,
	children,
}: {
	title: string;
	onClose: () => void;
	children: React.ReactNode;
}) {
	const { t } = useLingui();
	const titleId = React.useId();
	const panelRef = React.useRef<HTMLDivElement>(null);

	React.useEffect(() => {
		const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		panelRef.current?.focus({ preventScroll: true });
		return () => {
			if (opener?.isConnected) opener.focus({ preventScroll: true });
		};
	}, []);

	return (
		<div
			ref={panelRef}
			role="dialog"
			aria-modal="false"
			aria-labelledby={titleId}
			tabIndex={-1}
			style={{ maxWidth: "none" }}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.stopPropagation();
					onClose();
				}
			}}
			className="fixed inset-y-0 end-0 z-40 flex w-full flex-col border-s border-kumo-line bg-kumo-base shadow-xl outline-none sm:w-[min(32rem,90vw)]"
		>
			<header className="flex items-center gap-2 border-b border-kumo-line px-4 py-3">
				<h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold">
					{title}
				</h2>
				<Button variant="ghost" size="sm" shape="square" aria-label={t`Close`} onClick={onClose}>
					<X aria-hidden="true" size={16} />
				</Button>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
		</div>
	);
}
