import { createContext, type ComponentType } from "react";

import type { BlockInteraction, LinkTargetResolver, TableBlock } from "./types.js";

export interface TableOverrideProps {
	block: TableBlock;
	onAction: (interaction: BlockInteraction) => void;
	resolveLinkTarget?: LinkTargetResolver;
}

/**
 * Host components that draw some blocks in place of the defaults. `table` draws tables that
 * have `pagination` or `row_action_id`.
 */
export interface BlockOverrides {
	table?: ComponentType<TableOverrideProps>;
}

export const BlockOverridesContext = createContext<BlockOverrides>({});
