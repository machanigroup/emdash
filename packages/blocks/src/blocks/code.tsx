import { CodeBlock as KumoCodeBlock } from "@cloudflare/kumo";

import type { CodeBlock } from "../types.js";

export function CodeBlockComponent({ block }: { block: CodeBlock }) {
	return (
		<div className="[&_pre]:whitespace-pre-wrap! [&_pre]:wrap-anywhere!">
			<KumoCodeBlock code={block.code} lang={block.language} />
		</div>
	);
}
