import { LinkElementComponent } from "../elements/link.js";
import { renderElement } from "../render-element.js";
import type { ActionsBlock, BlockInteraction, LinkTargetResolver } from "../types.js";

export function ActionsBlockComponent({
	block,
	onAction,
	resolveLinkTarget,
}: {
	block: ActionsBlock;
	onAction: (interaction: BlockInteraction) => void;
	resolveLinkTarget?: LinkTargetResolver;
}) {
	return (
		// One action per line on phones (no row that wraps and leaves its last action alone), a wrapping row from the
		// sm breakpoint up.
		<div
			data-block="actions"
			className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:items-center"
		>
			{block.elements.map((el, i) => (
				<div key={"action_id" in el ? el.action_id : i}>
					{el.type === "link" ? (
						<LinkElementComponent element={el} resolveTarget={resolveLinkTarget} inActions />
					) : (
						renderElement(el, onAction, undefined, resolveLinkTarget)
					)}
				</div>
			))}
		</div>
	);
}
