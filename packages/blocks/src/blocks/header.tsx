import { renderElement } from "../render-element.js";
import type { BlockInteraction, HeaderBlock, LinkTargetResolver } from "../types.js";

export function HeaderBlockComponent({
	block,
	onAction,
	resolveLinkTarget,
}: {
	block: HeaderBlock;
	onAction?: (interaction: BlockInteraction) => void;
	resolveLinkTarget?: LinkTargetResolver;
}) {
	const title = (
		<h2 className="text-2xl leading-tight font-semibold text-balance text-kumo-default">
			{block.text}
		</h2>
	);
	if (!block.accessory || !onAction) return title;
	return (
		<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
			{title}
			<div className="shrink-0">
				{renderElement(block.accessory, onAction, undefined, resolveLinkTarget)}
			</div>
		</div>
	);
}
