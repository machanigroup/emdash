import type { HeaderBlock } from "../types.js";

export function HeaderBlockComponent({ block }: { block: HeaderBlock }) {
	return (
		<h2 className="text-2xl leading-tight font-semibold text-balance text-kumo-default">
			{block.text}
		</h2>
	);
}
