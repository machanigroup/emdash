// ── Composition Objects ──────────────────────────────────────────────────────

export interface ConfirmDialog {
	title: string;
	text: string;
	confirm: string;
	deny: string;
	style?: "danger";
}

// ── Elements ─────────────────────────────────────────────────────────────────

export interface ButtonElement {
	type: "button";
	action_id: string;
	label: string;
	style?: "primary" | "danger" | "secondary";
	value?: unknown;
	confirm?: ConfirmDialog;
}

export type LinkTarget =
	| {
			kind: "content";
			collection: string;
			id: string;
			locale?: string;
			/** Opens this saved version of the entry, read-only, instead of the editor. */
			revision?: string;
			/** With `revision`, asks to roll the entry back to that version, after a confirmation. */
			rollback?: boolean;
	  }
	| {
			kind: "plugin-page";
			path: string;
			/** Query parameters for the page, as `page_load` receives them in `query`. */
			query?: PageQuery;
	  }
	| { kind: "plugin-settings" }
	/**
	 * A screen of the admin itself, such as `/organizations/audit`. The host hides the link from
	 * users who can't open that screen.
	 */
	| { kind: "admin"; path: string; query?: PageQuery }
	| { kind: "external"; url: string };

/** A page's URL query: up to 20 parameters with short names and string values. */
export type PageQuery = Record<string, string>;

/** Host-resolved navigation that never dispatches a block action. */
export interface LinkElement {
	type: "link";
	label: string;
	target: LinkTarget;
	appearance?: "inline" | "primary" | "secondary";
	/** Shows the link as unavailable, with this reason beside it. */
	disabledReason?: string;
}

export type NavigationElement = LinkElement;

/** A button that opens a list of choices; picking one dispatches `action_id` with the item's value. */
export interface MenuElement {
	type: "menu";
	action_id: string;
	label: string;
	items: Array<{ label: string; value: string }>;
	style?: "primary" | "secondary";
}

export interface TextInputElement {
	type: "text_input";
	action_id: string;
	label: string;
	placeholder?: string;
	initial_value?: string;
	multiline?: boolean;
}

export interface NumberInputElement {
	type: "number_input";
	action_id: string;
	label: string;
	initial_value?: number;
	min?: number;
	max?: number;
}

export interface SelectElement {
	type: "select";
	action_id: string;
	label: string;
	options: Array<{ label: string; value: string }>;
	initial_value?: string;
	/** Plugin route that returns `{ items: Array<{ id, name }> }` to populate options dynamically */
	optionsRoute?: string;
}

export interface ToggleElement {
	type: "toggle";
	action_id: string;
	label: string;
	description?: string;
	initial_value?: boolean;
}

export interface SecretInputElement {
	type: "secret_input";
	action_id: string;
	label: string;
	placeholder?: string;
	has_value?: boolean;
}

export interface CheckboxElement {
	type: "checkbox";
	action_id: string;
	label: string;
	options: Array<{ label: string; value: string }>;
	initial_value?: string[];
}

export interface DateInputElement {
	type: "date_input";
	action_id: string;
	label: string;
	initial_value?: string;
	placeholder?: string;
}

/**
 * Picks a range of days in one control: a button that opens a calendar. Its value is
 * `{ from, to }`, each a `YYYY-MM-DD` day or `""` when that end is open.
 */
export interface DateRangeElement {
	type: "date_range";
	action_id: string;
	label: string;
	initial_value?: { from?: string; to?: string };
	/** Shown while no day is picked, such as "Any date". */
	placeholder?: string;
}

export interface ComboboxElement {
	type: "combobox";
	action_id: string;
	label: string;
	options: Array<{ label: string; value: string }>;
	initial_value?: string;
	placeholder?: string;
}

export interface RadioElement {
	type: "radio";
	action_id: string;
	label: string;
	options: Array<{ label: string; value: string }>;
	initial_value?: string;
}

export type RepeaterSubField =
	| TextInputElement
	| NumberInputElement
	| SelectElement
	| ToggleElement
	| MediaPickerElement;

/**
 * Array-of-objects field. Renders as a list of collapsible cards with inline
 * add/remove and drag-and-drop reordering. Sub-fields are scalar Block Kit
 * elements keyed by their `action_id`.
 *
 * Admin-authoring only: this element is rendered by the admin widget so plugin
 * blocks can capture repeating data. The runtime block renderer
 * (`renderElement`) deliberately returns `null` for `repeater` — repeater
 * values are persisted on the parent block and consumed by the plugin's own
 * runtime component, not re-rendered as a stand-alone block.
 */
export interface RepeaterElement {
	type: "repeater";
	action_id: string;
	label: string;
	/** Singular label used in the UI (e.g. "FAQ" → "Add FAQ"). */
	item_label?: string;
	fields: RepeaterSubField[];
	min_items?: number;
	max_items?: number;
	/**
	 * Default rows for the field. Note: the admin widget seeds new rows from
	 * the sub-field types (empty string / `false`), not from `initial_value`;
	 * plugins should populate persisted state via the form `values` payload
	 * instead of relying on `initial_value` for pre-filled rows.
	 */
	initial_value?: Array<Record<string, unknown>>;
}

/**
 * Picks an item from the media library (or uploads a new one). The stored value
 * is the selected asset's URL string, so this element is value-compatible with a
 * plain `text_input` — existing content continues to work after swapping.
 */
export interface MediaPickerElement {
	type: "media_picker";
	action_id: string;
	label: string;
	/** Mime-type prefix filter (e.g. "image/"). Defaults to "image/". */
	mime_type_filter?: string;
	initial_value?: string;
	placeholder?: string;
}

export type Element =
	| ButtonElement
	| TextInputElement
	| NumberInputElement
	| SelectElement
	| ToggleElement
	| SecretInputElement
	| CheckboxElement
	| DateInputElement
	| DateRangeElement
	| ComboboxElement
	| RadioElement
	| RepeaterElement
	| MediaPickerElement;

export type ActionElement = Element | NavigationElement | MenuElement;

// ── Form Fields (elements + optional condition) ──────────────────────────────

export type FieldCondition =
	| { field: string; eq?: unknown; neq?: never }
	| { field: string; neq?: unknown; eq?: never };

export type FormField = (
	| ButtonElement
	| TextInputElement
	| NumberInputElement
	| SelectElement
	| ToggleElement
	| SecretInputElement
	| CheckboxElement
	| DateInputElement
	| DateRangeElement
	| ComboboxElement
	| RadioElement
) & {
	condition?: FieldCondition;
};

// ── Block Sub-types ──────────────────────────────────────────────────────────

export interface TableColumn {
	key: string;
	label: string;
	/** Whether the user can hide the column from the table's Columns menu. */
	hideable?: boolean;
	/** Hidden until the user shows it from the Columns menu. */
	hidden_by_default?: boolean;
	/** A fixed width in rem, such as `"8rem"`; other columns share the rest. */
	width?: string;
	/** `element`: each row holds a button, link, or menu element under this column's key. */
	format?: "text" | "badge" | "relative_time" | "number" | "code" | "element";
	sortable?: boolean;
}

export interface StatItem {
	label: string;
	value: string | number;
	description?: string;
	trend?: "up" | "down" | "neutral";
}

/** A single data series for a timeseries chart. */
export interface ChartSeries {
	/** Display name shown in tooltips and legends */
	name: string;
	/** Array of `[timestamp_ms, value]` tuples ordered by time */
	data: [number, number][];
	/**
	 * Hex color for this series. If omitted, an automatic categorical color
	 * from the Kumo palette is assigned based on the series index.
	 */
	color?: string;
}

/** Timeseries-specific chart configuration */
export interface TimeseriesChartConfig {
	chart_type: "timeseries";
	/** Visual style of each series. Defaults to `"line"`. */
	style?: "line" | "bar";
	/** Array of time series to display */
	series: ChartSeries[];
	/** Label for the x-axis */
	x_axis_name?: string;
	/** Label for the y-axis */
	y_axis_name?: string;
	/** Height of the chart in pixels. Defaults to 350. */
	height?: number;
	/** Render a gradient fill beneath line series */
	gradient?: boolean;
}

/** Custom chart configuration using raw ECharts options (pie, etc.) */
export interface CustomChartConfig {
	chart_type: "custom";
	/** Raw ECharts option object — passed through to `chart.setOption()` */
	options: Record<string, unknown>;
	/** Height of the chart in pixels. Defaults to 350. */
	height?: number;
}

export type ChartConfig = TimeseriesChartConfig | CustomChartConfig;

// ── Blocks ───────────────────────────────────────────────────────────────────

interface BlockBase {
	block_id?: string;
}

export interface HeaderBlock extends BlockBase {
	type: "header";
	text: string;
	/** A link, button or menu beside the title, such as a switch to a wider scope. */
	accessory?: ActionElement;
}

export interface SectionBlock extends BlockBase {
	type: "section";
	text: string;
	accessory?: ActionElement;
}

export interface DividerBlock extends BlockBase {
	type: "divider";
}

export interface FieldsBlock extends BlockBase {
	type: "fields";
	fields: Array<{ label: string; value: string }>;
}

/**
 * Server-side pages for a table. Each cursor enables its control; `""` means the first page.
 * A control sends `page_action_id` with `{ cursor, page_size }`; choosing a page size sends
 * the first page's cursor with the new size.
 */
export interface TablePagination {
	page_size: number;
	/** Defaults to 25, 50 and 100. */
	page_sizes?: number[];
	first?: string;
	previous?: string;
	next?: string;
	last?: string;
	/** Where the page is, such as "51–100 of 1,203". */
	summary?: string;
}

export interface TableBlock extends BlockBase {
	type: "table";
	columns: TableColumn[];
	rows: Array<Record<string, unknown>>;
	next_cursor?: string;
	page_action_id: string;
	empty_text?: string;
	/** The table's accessible name. */
	label?: string;
	/** Pages with first, previous, next and last controls and a page size, in place of Load more. */
	pagination?: TablePagination;
	/**
	 * Makes each row open: clicking it sends a `block_action` with this ID and `{ id }`, the
	 * value of the row's `row_key` cell (`id` by default). Answer with a `panel`.
	 */
	row_action_id?: string;
	row_key?: string;
	/** The selected row's key, highlighted while its panel is open. */
	selected_row?: string;
	/** Filters shown in the table's toolbar, in a row. */
	filters?: FormBlock;
	/** Buttons, links and menus at the end of the table's toolbar, such as Export or Add. */
	actions?: ActionElement[];
}

export interface ActionsBlock extends BlockBase {
	type: "actions";
	elements: ActionElement[];
}

export interface StatsBlock extends BlockBase {
	type: "stats";
	items: StatItem[];
}

export interface FormBlock extends BlockBase {
	type: "form";
	fields: FormField[];
	/** `style: "primary"` makes the submit button the page's main action. */
	submit: { label: string; action_id: string; style?: "primary" | "secondary" };
	/** `inline` lays the fields out in a wrapping row, as filters above a table. */
	layout?: "stack" | "inline";
	/**
	 * Sends `submit` as soon as a field changes (text after a short pause), with no submit button.
	 * `submit.label` still names the group for screen readers.
	 */
	auto_submit?: boolean;
	/** Offers a Clear filters button while any field has a value; it empties them and submits. */
	clearable?: boolean;
}

export interface ImageBlock extends BlockBase {
	type: "image";
	url: string;
	alt: string;
	title?: string;
}

export interface ContextBlock extends BlockBase {
	type: "context";
	text: string;
}

export interface ColumnsBlock extends BlockBase {
	type: "columns";
	columns: Block[][];
}

export interface ChartBlock extends BlockBase {
	type: "chart";
	config: ChartConfig;
}

export interface BannerBlock extends BlockBase {
	type: "banner";
	title?: string;
	description?: string;
	variant?: "default" | "alert" | "error";
}

export interface MeterBlock extends BlockBase {
	type: "meter";
	label: string;
	value: number;
	max?: number;
	min?: number;
	custom_value?: string;
}

export interface CodeBlock extends BlockBase {
	type: "code";
	code: string;
	language?: "ts" | "tsx" | "jsonc" | "bash" | "css";
}

export interface TabPanel {
	label: string;
	blocks: Block[];
}

export interface TabBlock extends BlockBase {
	type: "tab";
	panels: TabPanel[];
	default_tab?: number;
}

export interface EmptyBlock extends BlockBase {
	type: "empty";
	title: string;
	description?: string;
	command_line?: string;
	size?: "sm" | "base" | "lg";
	actions?: ActionElement[];
}

export interface AccordionBlock extends BlockBase {
	type: "accordion";
	label: string;
	blocks: Block[];
	default_open?: boolean;
}

/** One field of a timeline item's change, shown as its value before and after. */
export interface TimelineChange {
	label: string;
	before?: string;
	after?: string;
}

export interface TimelineItem {
	id: string;
	/** ISO 8601 time. Items are grouped under the day it falls on in the viewer's timezone. */
	timestamp: string;
	/** Who did it. Without `avatar_url`, the avatar shows the name's initials. */
	actor?: { name: string; avatar_url?: string };
	/** What happened, as a sentence: "Priya published Annual report in Stories". */
	text: string;
	badge?: { label: string; variant?: "default" | "success" | "warning" | "danger" };
	/** A line under the sentence, such as the collection or the endpoint. */
	context?: string;
	/** Field-by-field changes, folded under `changes_label`. */
	changes?: TimelineChange[];
	/** The disclosure's label, such as "3 fields changed". Defaults to the number of changes. */
	changes_label?: string;
	/** Links, buttons and menus for the item. */
	actions?: ActionElement[];
}

/**
 * A history of events grouped by day, newest first, with an avatar and a sentence for each.
 * With `page_action_id` and `next_cursor`, a button below the list dispatches `page_action_id`
 * with `{ cursor: next_cursor }`.
 */
export interface TimelineBlock extends BlockBase {
	type: "timeline";
	items: TimelineItem[];
	page_action_id?: string;
	next_cursor?: string;
	/** The button's label. Defaults to "Show older". */
	more_label?: string;
	empty_text?: string;
}

export type Block =
	| HeaderBlock
	| SectionBlock
	| DividerBlock
	| FieldsBlock
	| TableBlock
	| ActionsBlock
	| StatsBlock
	| FormBlock
	| ImageBlock
	| ContextBlock
	| ColumnsBlock
	| ChartBlock
	| BannerBlock
	| MeterBlock
	| CodeBlock
	| TabBlock
	| EmptyBlock
	| AccordionBlock
	| TimelineBlock;

// ── Interactions ─────────────────────────────────────────────────────────────

export interface BlockAction {
	type: "block_action";
	action_id: string;
	block_id?: string;
	value?: unknown;
	/** Admin page or widget that originated the interaction. */
	page?: string;
	/** The admin page's URL query when the interaction happened. */
	query?: PageQuery;
}

export interface FormSubmit {
	type: "form_submit";
	action_id: string;
	block_id?: string;
	values: Record<string, unknown>;
	/** Admin page or widget that originated the interaction. */
	page?: string;
	/** The admin page's URL query when the interaction happened. */
	query?: PageQuery;
}

export interface PageLoad {
	type: "page_load";
	page: string;
	/** The admin page's URL query, such as filters a previous response set with `query`. */
	query?: PageQuery;
}

interface PluginUiContextBase {
	locale: string;
	direction: "ltr" | "rtl";
	contentLocale?: string;
}

/** Context derived and attached by the EmDash host for Block Kit requests. */
export type PluginUiContext = PluginUiContextBase &
	(
		| {
				surface: "admin-page" | "dashboard-widget";
				entry?: never;
				extensionId?: never;
		  }
		| {
				surface: "content-editor-panel" | "content-editor-action";
				/** Saved entry identity resolved by the host for this invocation. */
				entry: {
					collection: string;
					id: string;
					locale: string | null;
					version: number;
				};
				/** Manifest-declared panel or action selected by the host. */
				extensionId: string;
		  }
	);

export type LinkTargetResolver = (target: LinkTarget) => string | null;

export type BlockInteraction = BlockAction | FormSubmit | PageLoad;

export type ContentEditorPanelInteraction =
	| { type: "panel_load" }
	| (Omit<BlockAction, "page"> & { draft?: EditorDraftSnapshot })
	| (Omit<FormSubmit, "page"> & { draft?: EditorDraftSnapshot });

export interface ContentEditorActionInvocation {
	type: "editor_action";
	draft?: EditorDraftSnapshot;
}

export interface EditorDraftFieldDefinition {
	slug: string;
	label: string;
	type: string;
	required: boolean;
	translatable: boolean;
	validation?: Record<string, unknown>;
	options?: unknown;
}

export interface EditorDraftSnapshot {
	collection: string;
	entryId: string;
	locale: string | null;
	baseRevision: string;
	invocationId: string;
	fields: Record<string, unknown>;
	fieldDefinitions: EditorDraftFieldDefinition[];
}

export type EditorDraftPatchOperation =
	| { op: "set"; field: string; value: unknown }
	| { op: "clear"; field: string };

export interface EditorDraftPatchEffect {
	type: "editor-draft-patch";
	operations: EditorDraftPatchOperation[];
}

export interface EditorDraftInvocationReceipt {
	entryId: string;
	locale: string | null;
	baseRevision: string;
	generation: number;
	invocationId: string;
	fieldDefinitions: EditorDraftFieldDefinition[];
}

// ── Response ─────────────────────────────────────────────────────────────────

export interface BlockResponse {
	blocks: Block[];
	toast?: { message: string; type: "success" | "error" | "info" };
	patch?: EditorDraftPatchEffect;
	refresh?: true;
	navigate?: LinkTarget;
	/**
	 * Replaces the admin page's URL query without reloading, so the page's state (filters, the
	 * selected item) can be shared and survives a reload. An empty object clears it.
	 */
	query?: PageQuery;
	/**
	 * Opens a side panel with these blocks, such as a row's details. Closing it sends a
	 * `block_action` with `close_action_id`. A response without `panel` closes it.
	 */
	panel?: { title: string; blocks: Block[]; close_action_id: string };
	/**
	 * Downloads a file: the host requests the plugin's `route` with `GET` and this query, and
	 * saves what it returns, named by its `Content-Disposition`. Use a route with
	 * `response: "raw"`.
	 */
	download?: { route: string; query?: PageQuery };
}

/** Bounded host effects returned by a content-editor action route. */
export interface ContentEditorActionResponse {
	toast?: { message: string; type: "success" | "error" | "info" };
	refresh?: true;
	navigate?: LinkTarget;
	patch?: EditorDraftPatchEffect;
}
