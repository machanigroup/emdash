import { Link, LinkButton } from "@cloudflare/kumo";

import type { LinkElement, LinkTargetResolver } from "../types.js";

export function LinkElementComponent({
	element,
	resolveTarget,
	inActions = false,
}: {
	element: LinkElement;
	resolveTarget?: LinkTargetResolver;
	/** In an actions row a link without an appearance is drawn as a ghost button, so it lines up with the buttons beside it. */
	inActions?: boolean;
}) {
	if (element.disabledReason !== undefined) {
		return (
			<span className="inline-flex flex-col">
				<span aria-disabled="true" className="text-kumo-subtle">
					{element.label}
				</span>
				<span className="text-xs text-kumo-subtle">{element.disabledReason}</span>
			</span>
		);
	}

	const href = resolveTarget?.(element.target) ?? null;
	if (!href) return null;

	const external = element.target.kind === "external";
	const appearance = element.appearance ?? (inActions ? "ghost" : "inline");
	if (appearance !== "inline") {
		return (
			<LinkButton href={href} variant={appearance} external={external}>
				{element.label}
			</LinkButton>
		);
	}

	return (
		<Link
			href={href}
			target={external ? "_blank" : undefined}
			rel={external ? "noopener noreferrer" : undefined}
		>
			{element.label}
			{external ? <Link.ExternalIcon aria-hidden="true" /> : null}
		</Link>
	);
}
