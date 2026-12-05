/**
 * A form for a `json` field that declares a shape. Each change writes the
 * whole value back, keeping keys the shape does not declare.
 */

import { Button, Collapsible, Input, InputArea, Label, Switch } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, CaretDown, Plus, Trash } from "@phosphor-icons/react";
import * as React from "react";
import { flushSync } from "react-dom";

import {
	emptyJsonShapeValue,
	hasJsonValue,
	inferJsonShape,
	isJsonRecord,
	jsonItemSummary,
	jsonMemberLabel,
	jsonShapeMatches,
	type JsonShape,
	type JsonShapeMember,
} from "../lib/json-shape.js";
import { cn } from "../lib/utils.js";
import { ImageFieldRenderer, mediaDisplayUrl, type ImageFieldValue } from "./ImageFieldRenderer.js";
import { PortableTextEditor } from "./PortableTextEditor";

export interface JsonShapeFieldProps {
	id: string;
	label: string;
	shape: JsonShape;
	value: unknown;
	onChange: (value: unknown) => void;
	readOnly?: boolean;
}

export function JsonShapeField({
	id,
	label,
	shape,
	value,
	onChange,
	readOnly,
}: JsonShapeFieldProps) {
	return (
		<ShapeNode
			id={id}
			label={label}
			shape={shape}
			value={value}
			onChange={onChange}
			readOnly={readOnly}
			depth={0}
		/>
	);
}

interface ShapeNodeProps extends JsonShapeFieldProps {
	depth: number;
	/** The header of the block holding this node already names it, so the node draws no label of its own. */
	labelledBy?: string;
}

/** A label that wraps a long unbroken word, such as a list item's text, instead of widening the form. */
function wrapping(label: string) {
	return <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>;
}

function Description({ id, text }: { id: string; text?: string }) {
	if (!text) return null;
	return (
		<p id={id} className="text-xs leading-4 text-kumo-subtle [overflow-wrap:anywhere]">
			{text}
		</p>
	);
}

/** Whether `value` is the kind of value `shape` draws. What's inside a container is checked by its own node. */
function fitsKind(shape: JsonShape, value: unknown) {
	if (value == null) return true;
	switch (shape.type) {
		case "object":
		case "map":
			return isJsonRecord(value);
		case "list":
			return Array.isArray(value);
		case "text":
			return typeof value === "string" || typeof value === "number";
		case "richText":
			return typeof value === "string" || Array.isArray(value);
		case "image":
		case "link":
			return typeof value === "string" || isJsonRecord(value);
		case "number":
			return typeof value === "number";
		case "boolean":
			return typeof value === "boolean";
	}
}

function ShapeNode(props: ShapeNodeProps) {
	const { shape } = props;
	if (!fitsKind(shape, props.value)) {
		const { shape: _shape, ...rest } = props;
		return <MismatchNode {...rest} />;
	}
	switch (shape.type) {
		case "object":
			return <ObjectNode {...props} shape={shape} />;
		case "list":
			return <ListNode {...props} shape={shape} />;
		case "map":
			return <MapNode {...props} shape={shape} />;
		case "text":
			return <TextNode {...props} shape={shape} />;
		case "richText":
			return <RichTextNode {...props} shape={shape} />;
		case "image":
			return <ImageNode {...props} shape={shape} />;
		case "link":
			return <LinkNode {...props} shape={shape} />;
		case "number":
			return <NumberNode {...props} shape={shape} />;
		case "boolean":
			return <BooleanNode {...props} shape={shape} />;
	}
}

type NodeProps<T extends JsonShape["type"]> = Omit<ShapeNodeProps, "shape"> & {
	shape: Extract<JsonShape, { type: T }>;
};

/**
 * A value of the wrong kind for its shape is drawn as it is stored, so a save
 * never drops it unseen and no one has to edit it as JSON.
 */
function MismatchNode({
	id,
	label,
	value,
	onChange,
	readOnly,
	depth = 1,
	labelledBy,
}: Omit<ShapeNodeProps, "shape" | "depth"> & { depth?: number }) {
	const { t } = useLingui();
	const shape = React.useMemo(() => inferJsonShape(value), [value]);
	const noteId = `${id}-as-stored`;
	return (
		<div className="grid min-w-0 gap-2">
			<p id={noteId} className="text-xs leading-4 text-kumo-subtle [overflow-wrap:anywhere]">
				{t`This value doesn’t match the structure defined for it, so it’s shown as it is stored. Nothing in it is lost.`}
			</p>
			<ShapeNode
				id={id}
				label={label}
				shape={shape}
				value={value}
				onChange={onChange}
				readOnly={readOnly}
				depth={depth}
				labelledBy={labelledBy}
			/>
		</div>
	);
}

const LARGE_SHAPE_FIELDS = 15;
const OPEN_OBJECT_FIELDS = 4;
const OPEN_LIST_ITEMS = 3;
const FOCUSABLE = "button, input, textarea, select, [contenteditable=true], [tabindex]";

/** The lower-case text of the field filter, or "" when there is none. */
const FilterContext = React.createContext("");

function isContainer(shape: JsonShape) {
	return shape.type === "object" || shape.type === "list" || shape.type === "map";
}

function fitsContainer(shape: JsonShape, value: unknown) {
	if (value == null) return true;
	return shape.type === "list" ? Array.isArray(value) : isJsonRecord(value);
}

function containerSummary(shape: JsonShape, value: unknown) {
	if (shape.type === "list") return itemCount(Array.isArray(value) ? value.length : 0);
	if (shape.type === "map") return entryCount(isJsonRecord(value) ? Object.keys(value).length : 0);
	return undefined;
}

interface BlockProps {
	id: string;
	label: string;
	summary?: string;
	defaultOpen: boolean;
	/** Opens the block while the field filter matches it or something inside it. */
	matches?: boolean;
	actions?: React.ReactNode;
	children: (labelId: string) => React.ReactNode;
}

function Block({
	id,
	label,
	summary,
	defaultOpen,
	matches = false,
	actions,
	children,
}: BlockProps) {
	const query = React.useContext(FilterContext);
	const [open, setOpen] = React.useState(defaultOpen);
	React.useEffect(() => {
		if (query && matches) setOpen(true);
	}, [query, matches]);
	const labelId = `${id}-label`;
	return (
		<div
			id={`${id}-block`}
			className="min-w-0 rounded-lg border border-kumo-line bg-kumo-base"
			// The browser can only focus a control its own check flags once the control is shown.
			onInvalidCapture={() => flushSync(() => setOpen(true))}
		>
			<Collapsible.Root open={open} onOpenChange={setOpen}>
				<div className={cn("flex min-w-0 items-center gap-1", actions && "pe-1")}>
					<Collapsible.Trigger
						id={labelId}
						render={
							<Button
								type="button"
								variant="ghost"
								className="h-auto min-h-10 min-w-0 flex-1 justify-start gap-2 px-3 py-2 text-start font-medium whitespace-normal"
							/>
						}
					>
						<CaretDown
							aria-hidden="true"
							className={cn(
								"size-4 shrink-0 text-kumo-subtle transition-transform duration-150 ease-out motion-reduce:transition-none",
								!open && "-rotate-90 rtl:rotate-90",
							)}
						/>
						<span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
							{label}
							{summary && (
								<span dir="auto" className="block truncate text-xs font-normal text-kumo-subtle">
									{summary}
								</span>
							)}
						</span>
					</Collapsible.Trigger>
					{actions}
				</div>
				<Collapsible.Panel
					hiddenUntilFound
					className="[&[hidden]:not([hidden='until-found'])]:hidden"
				>
					<div className="grid min-w-0 gap-4 border-t border-kumo-line p-3">
						{children(labelId)}
					</div>
				</Collapsible.Panel>
			</Collapsible.Root>
		</div>
	);
}

interface ObjectMembersProps {
	id: string;
	fields: JsonShapeMember[];
	record: Record<string, unknown>;
	onMemberChange: (key: string, value: unknown) => void;
	readOnly?: boolean;
	depth: number;
	defaultOpen: (member: JsonShapeMember) => boolean;
}

function ObjectMembers({
	id,
	fields,
	record,
	onMemberChange,
	readOnly,
	depth,
	defaultOpen,
}: ObjectMembersProps) {
	const query = React.useContext(FilterContext);
	return fields.map((member) => {
		const memberId = `${id}.${member.key}`;
		const memberLabel = jsonMemberLabel(member);
		const value = record[member.key];
		const node = (labelledBy?: string) => (
			<ShapeNode
				id={memberId}
				label={memberLabel}
				shape={member}
				value={value}
				onChange={(next) => onMemberChange(member.key, next)}
				readOnly={readOnly}
				depth={depth}
				labelledBy={labelledBy}
			/>
		);
		if (!isContainer(member) || !fitsContainer(member, value)) {
			return <React.Fragment key={member.key}>{node()}</React.Fragment>;
		}
		return (
			<Block
				key={member.key}
				id={memberId}
				label={memberLabel}
				summary={containerSummary(member, value)}
				defaultOpen={defaultOpen(member)}
				matches={query !== "" && jsonShapeMatches(member, memberLabel, query)}
			>
				{node}
			</Block>
		);
	});
}

function itemCount(count: number) {
	return plural(count, { one: "# item", other: "# items" });
}

function entryCount(count: number) {
	return plural(count, { one: "# entry", other: "# entries" });
}

function nestedDefaultOpen(member: JsonShapeMember) {
	return member.type !== "object" || member.fields.length <= OPEN_OBJECT_FIELDS;
}

function ObjectNode({
	id,
	label,
	shape,
	value,
	onChange,
	readOnly,
	depth,
	labelledBy,
}: NodeProps<"object">) {
	const record = isJsonRecord(value) ? value : {};
	if (depth === 0 && !labelledBy) {
		return (
			<RootObject
				id={id}
				label={label}
				shape={shape}
				record={record}
				onChange={onChange}
				readOnly={readOnly}
			/>
		);
	}
	return (
		<div
			id={id}
			role="group"
			aria-labelledby={labelledBy}
			aria-label={labelledBy ? undefined : label}
			className="grid min-w-0 gap-4"
		>
			<Description id={`${id}-description`} text={shape.description} />
			<ObjectMembers
				id={id}
				fields={shape.fields}
				record={record}
				onMemberChange={(key, next) => onChange({ ...record, [key]: next })}
				readOnly={readOnly}
				depth={depth + 1}
				defaultOpen={nestedDefaultOpen}
			/>
		</div>
	);
}

/**
 * The field itself. A large shape shows only the members this entry uses and
 * offers the rest under "Other fields", with a filter to find a member by label.
 */
function RootObject({
	id,
	label,
	shape,
	record,
	onChange,
	readOnly,
}: {
	id: string;
	label: string;
	shape: Extract<JsonShape, { type: "object" }>;
	record: Record<string, unknown>;
	onChange: (value: unknown) => void;
	readOnly?: boolean;
}) {
	const { t } = useLingui();
	const large = shape.fields.length > LARGE_SHAPE_FIELDS;
	const [query, setQuery] = React.useState("");
	const [kept, setKept] = React.useState(
		() =>
			new Set(
				shape.fields
					.filter((member) => member.required || hasJsonValue(record[member.key]))
					.map((member) => member.key),
			),
	);
	const [firstOpen] = React.useState(
		() =>
			shape.fields.find((member) => isContainer(member) && hasJsonValue(record[member.key]))?.key,
	);
	const [added, setAdded] = React.useState<ReadonlySet<string>>(() => new Set());
	const [focusKey, setFocusKey] = React.useState<string | null>(null);

	React.useEffect(() => {
		if (!focusKey) return;
		setFocusKey(null);
		const memberId = `${id}.${focusKey}`;
		const element =
			document.getElementById(`${memberId}-label`) ?? document.getElementById(memberId);
		const target = element?.matches(FOCUSABLE)
			? element
			: element?.querySelector<HTMLElement>(FOCUSABLE);
		target?.focus();
	}, [focusKey, id]);

	const filter = query.trim().toLocaleLowerCase();
	const shown = (member: JsonShapeMember) =>
		!large || kept.has(member.key) || hasJsonValue(record[member.key]);
	const matches = (member: JsonShapeMember) =>
		!filter || jsonShapeMatches(member, jsonMemberLabel(member), filter);
	const visible = shape.fields.filter((member) => shown(member) && matches(member));
	const declared = new Set(shape.fields.map((member) => member.key));
	const undeclared = filter ? [] : Object.keys(record).filter((key) => !declared.has(key));
	const others = shape.fields.filter((member) => !shown(member) && matches(member));

	const keep = (key: string) => {
		if (!kept.has(key)) setKept((current) => new Set(current).add(key));
	};
	const legendId = `${id}-legend`;
	const othersId = `${id}-others`;

	return (
		<div id={id} role="group" aria-labelledby={legendId} className="grid min-w-0 gap-3">
			<Label>
				<span id={legendId}>{label}</span>
			</Label>
			<Description id={`${id}-description`} text={shape.description} />
			{large && (
				<Input
					type="search"
					aria-label={t`Find a field`}
					placeholder={t`Find a field`}
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.preventDefault();
					}}
				/>
			)}
			<FilterContext.Provider value={filter}>
				<ObjectMembers
					id={id}
					fields={visible}
					record={record}
					onMemberChange={(key, next) => {
						keep(key);
						onChange({ ...record, [key]: next });
					}}
					readOnly={readOnly}
					depth={1}
					defaultOpen={(member) => member.key === firstOpen || added.has(member.key)}
				/>
			</FilterContext.Provider>
			{filter && visible.length === 0 && others.length === 0 && (
				<p className="text-sm text-kumo-subtle [overflow-wrap:anywhere]">
					{t`No fields match “${query.trim()}”`}
				</p>
			)}
			{undeclared.length > 0 && (
				<UndeclaredValues
					id={`${id}.other-values`}
					keys={undeclared}
					record={record}
					onChange={onChange}
					readOnly={readOnly}
				/>
			)}
			{others.length > 0 && (
				<div
					role="group"
					aria-labelledby={othersId}
					className="grid min-w-0 gap-2 rounded-lg border border-dashed border-kumo-line p-3"
				>
					<p id={othersId} className="text-sm font-medium text-kumo-default">
						{t`Other fields`}
					</p>
					<p className="text-xs leading-4 text-kumo-subtle">
						{t`This entry does not use these fields yet. Add one to edit it.`}
					</p>
					<div className="flex min-w-0 flex-wrap gap-2">
						{others.map((member) => {
							const memberLabel = jsonMemberLabel(member);
							return (
								<Button
									key={member.key}
									type="button"
									variant="outline"
									size="sm"
									icon={<Plus />}
									disabled={readOnly}
									aria-label={t`Add ${memberLabel}`}
									className="h-auto min-h-8 max-w-full py-1 text-start whitespace-normal [overflow-wrap:anywhere]"
									onClick={() => {
										keep(member.key);
										setAdded((current) => new Set(current).add(member.key));
										setFocusKey(member.key);
									}}
								>
									{memberLabel}
								</Button>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
}

/**
 * Keys the entry holds that its shape doesn't declare, drawn as stored under one closed block,
 * so every value can be reached without JSON.
 */
function UndeclaredValues({
	id,
	keys,
	record,
	onChange,
	readOnly,
}: {
	id: string;
	keys: string[];
	record: Record<string, unknown>;
	onChange: (value: unknown) => void;
	readOnly?: boolean;
}) {
	const { t } = useLingui();
	const subset = Object.fromEntries(keys.map((key) => [key, record[key]]));
	const [shape] = React.useState(() => inferJsonShape(subset));
	return (
		<Block
			id={id}
			label={t`Other values`}
			summary={plural(keys.length, { one: "# value", other: "# values" })}
			defaultOpen={false}
		>
			{(labelId) => (
				<>
					<p className="text-xs leading-4 text-kumo-subtle">
						{t`This entry holds these values, but the field’s structure doesn’t describe them, so they’re shown as stored.`}
					</p>
					<ShapeNode
						id={id}
						label={t`Other values`}
						shape={shape}
						value={subset}
						onChange={(next) => {
							const nextRecord = isJsonRecord(next) ? next : {};
							const merged: Record<string, unknown> = {};
							for (const [key, member] of Object.entries(record)) {
								if (!keys.includes(key)) merged[key] = member;
								else if (Object.hasOwn(nextRecord, key)) merged[key] = nextRecord[key];
							}
							for (const [key, member] of Object.entries(nextRecord)) {
								if (!Object.hasOwn(merged, key)) merged[key] = member;
							}
							onChange(merged);
						}}
						readOnly={readOnly}
						depth={1}
						labelledBy={labelId}
					/>
				</>
			)}
		</Block>
	);
}

function ListNode({
	id,
	label,
	shape,
	value,
	onChange,
	readOnly,
	depth,
	labelledBy,
}: NodeProps<"list">) {
	const { t } = useLingui();
	const keys = React.useRef<string[]>([]);
	const nextKey = React.useRef(0);
	const [startedShort] = React.useState(
		() => !Array.isArray(value) || value.length <= OPEN_LIST_ITEMS,
	);
	const [addedKeys, setAddedKeys] = React.useState<ReadonlySet<string>>(() => new Set());
	const items: unknown[] = Array.isArray(value) ? value : [];
	while (keys.current.length < items.length) keys.current.push(`item-${nextKey.current++}`);
	if (keys.current.length > items.length) keys.current.length = items.length;

	const canAdd = !readOnly && (shape.maxItems === undefined || items.length < shape.maxItems);
	const canRemove = !readOnly && items.length > (shape.minItems ?? 0);
	const labelId = `${id}-label`;

	const move = (from: number, to: number) => {
		const nextItems = [...items];
		const [moved] = nextItems.splice(from, 1);
		nextItems.splice(to, 0, moved);
		const nextKeys = [...keys.current];
		const [movedKey] = nextKeys.splice(from, 1);
		nextKeys.splice(to, 0, movedKey!);
		keys.current = nextKeys;
		onChange(nextItems);
	};

	return (
		<div
			id={id}
			role="group"
			aria-labelledby={labelledBy ?? labelId}
			className="grid min-w-0 gap-2"
		>
			{!labelledBy && (
				<span
					id={labelId}
					className="text-base font-medium text-kumo-default [overflow-wrap:anywhere]"
				>
					{label}
				</span>
			)}
			<Description id={`${id}-description`} text={shape.description} />
			{items.length === 0 ? (
				<p className="rounded-lg border-2 border-dashed p-4 text-center text-xs leading-4 text-kumo-subtle">
					{t`No items yet`}
				</p>
			) : (
				<ol className="grid min-w-0 gap-2">
					{items.map((item, index) => {
						const key = keys.current[index]!;
						const position = index + 1;
						const summary = jsonItemSummary(shape.items, item);
						const itemLabel = summary ? t`Item ${position}: ${summary}` : t`Item ${position}`;
						const actions = readOnly ? null : (
							<>
								<Button
									type="button"
									variant="ghost"
									shape="square"
									size="sm"
									disabled={index === 0}
									aria-label={t`Move item ${position} up`}
									onClick={() => move(index, index - 1)}
								>
									<ArrowUp className="h-3.5 w-3.5" />
								</Button>
								<Button
									type="button"
									variant="ghost"
									shape="square"
									size="sm"
									disabled={index === items.length - 1}
									aria-label={t`Move item ${position} down`}
									onClick={() => move(index, index + 1)}
								>
									<ArrowDown className="h-3.5 w-3.5" />
								</Button>
								{canRemove && (
									<Button
										type="button"
										variant="ghost"
										shape="square"
										size="sm"
										aria-label={t`Remove item ${position}`}
										onClick={() => {
											keys.current = keys.current.filter((_, i) => i !== index);
											onChange(items.filter((_, i) => i !== index));
										}}
									>
										<Trash className="h-3.5 w-3.5 text-kumo-danger" />
									</Button>
								)}
							</>
						);
						return (
							<li key={key} className="min-w-0">
								<Block
									id={`${id}.${index}`}
									label={t`Item ${position}`}
									summary={summary}
									defaultOpen={startedShort || addedKeys.has(key)}
									actions={actions}
								>
									{(itemLabelId) => (
										<ShapeNode
											id={`${id}.${index}`}
											label={shape.items.label ?? itemLabel}
											shape={shape.items}
											value={item}
											onChange={(next) =>
												onChange(items.map((old, i) => (i === index ? next : old)))
											}
											readOnly={readOnly}
											depth={depth + 1}
											labelledBy={itemLabelId}
										/>
									)}
								</Block>
							</li>
						);
					})}
				</ol>
			)}
			{canAdd && (
				<div>
					<Button
						type="button"
						variant="outline"
						size="sm"
						icon={<Plus />}
						onClick={() => {
							const key = `item-${nextKey.current++}`;
							keys.current = [...keys.current, key];
							setAddedKeys((current) => new Set(current).add(key));
							onChange([...items, emptyJsonShapeValue(shape.items)]);
						}}
					>
						{t`Add item`}
					</Button>
				</div>
			)}
		</div>
	);
}

function MapNode({
	id,
	label,
	shape,
	value,
	onChange,
	readOnly,
	depth,
	labelledBy,
}: NodeProps<"map">) {
	const { t } = useLingui();
	const record = isJsonRecord(value) ? value : {};
	const entries = Object.entries(record);
	const keyLabel = shape.keyLabel ?? t`Key`;
	const valueLabel = shape.values.label ?? t`Value`;
	const labelId = `${id}-label`;
	const [newKey, setNewKey] = React.useState("");
	const [addedKeys, setAddedKeys] = React.useState<ReadonlySet<string>>(() => new Set());
	const [startedShort] = React.useState(() => entries.length <= OPEN_LIST_ITEMS);
	const trimmedNewKey = newKey.trim();
	const newKeyTaken = Object.hasOwn(record, trimmedNewKey);

	const rename = (from: string, to: string) => {
		const next: Record<string, unknown> = {};
		for (const [key, member] of entries) next[key === from ? to : key] = member;
		onChange(next);
	};
	const remove = (key: string) => {
		const next = { ...record };
		delete next[key];
		onChange(next);
	};
	const add = () => {
		if (!trimmedNewKey || newKeyTaken) return;
		setAddedKeys((current) => new Set(current).add(trimmedNewKey));
		onChange({ ...record, [trimmedNewKey]: emptyJsonShapeValue(shape.values) });
		setNewKey("");
	};

	return (
		<div
			id={id}
			role="group"
			aria-labelledby={labelledBy ?? labelId}
			className="@container grid min-w-0 gap-2"
		>
			{!labelledBy && (
				<span
					id={labelId}
					className="text-base font-medium text-kumo-default [overflow-wrap:anywhere]"
				>
					{label}
				</span>
			)}
			<Description id={`${id}-description`} text={shape.description} />
			{entries.length === 0 ? (
				<p className="rounded-lg border-2 border-dashed p-4 text-center text-xs leading-4 text-kumo-subtle">
					{t`No entries yet`}
				</p>
			) : (
				<ul className="grid min-w-0 gap-2">
					{entries.map(([key, member], index) => {
						const entryId = `${id}.${index}`;
						const removeButton = readOnly ? null : (
							<Button
								type="button"
								variant="ghost"
								shape="square"
								size="sm"
								aria-label={t`Remove ${key}`}
								onClick={() => remove(key)}
							>
								<Trash className="h-3.5 w-3.5 text-kumo-danger" />
							</Button>
						);
						const keyInput = (
							<MapKeyInput
								id={`${entryId}.key`}
								label={keyLabel}
								value={key}
								taken={(next) => next !== key && Object.hasOwn(record, next)}
								onCommit={(next) => rename(key, next)}
								readOnly={readOnly}
							/>
						);
						if (!isContainer(shape.values)) {
							return (
								<li
									key={key}
									className="grid min-w-0 items-end gap-2 rounded-lg border border-kumo-line p-3 @md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] [&_input]:min-w-0 [&>*]:min-w-0"
								>
									{keyInput}
									<ShapeNode
										id={`${entryId}.value`}
										label={valueLabel}
										shape={shape.values}
										value={member}
										onChange={(next) => onChange({ ...record, [key]: next })}
										readOnly={readOnly}
										depth={depth + 1}
									/>
									<div className="flex justify-end">{removeButton}</div>
								</li>
							);
						}
						return (
							<li key={key} className="min-w-0">
								<Block
									id={entryId}
									label={key}
									summary={containerSummary(shape.values, member)}
									defaultOpen={startedShort || addedKeys.has(key)}
									actions={removeButton}
								>
									{(entryLabelId) => (
										<>
											{keyInput}
											<ShapeNode
												id={`${entryId}.value`}
												label={valueLabel}
												shape={shape.values}
												value={member}
												onChange={(next) => onChange({ ...record, [key]: next })}
												readOnly={readOnly}
												depth={depth + 1}
												labelledBy={entryLabelId}
											/>
										</>
									)}
								</Block>
							</li>
						);
					})}
				</ul>
			)}
			{!readOnly && (
				<div className="grid min-w-0 items-end gap-2 @md:grid-cols-[minmax(0,1fr)_auto]">
					<Input
						id={`${id}.new-key`}
						label={t`New ${keyLabel}`}
						dir="auto"
						value={newKey}
						onChange={(event) => setNewKey(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter") return;
							event.preventDefault();
							add();
						}}
						error={newKeyTaken ? t`${trimmedNewKey} is already in the list` : undefined}
					/>
					<div>
						<Button
							type="button"
							variant="outline"
							size="sm"
							icon={<Plus />}
							disabled={!trimmedNewKey || newKeyTaken}
							onClick={add}
						>
							{t`Add entry`}
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}

/** A map entry's key, renamed when the input loses focus. An empty or taken key goes back to the old one. */
function MapKeyInput({
	id,
	label,
	value,
	taken,
	onCommit,
	readOnly,
}: {
	id: string;
	label: string;
	value: string;
	taken: (key: string) => boolean;
	onCommit: (key: string) => void;
	readOnly?: boolean;
}) {
	const { t } = useLingui();
	const [text, setText] = React.useState(value);
	const trimmed = text.trim();
	const clash = trimmed !== value && taken(trimmed);
	return (
		<Input
			id={id}
			label={wrapping(label)}
			dir="auto"
			value={text}
			disabled={readOnly}
			onChange={(event) => setText(event.target.value)}
			onBlur={() => {
				if (trimmed && trimmed !== value && !clash) onCommit(trimmed);
				else setText(value);
			}}
			error={clash ? t`${trimmed} is already in the list` : !trimmed ? t`Enter a key` : undefined}
		/>
	);
}

function TextNode({ id, label, shape, value, onChange, readOnly }: NodeProps<"text">) {
	const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
	const common = {
		id,
		label: wrapping(label),
		value: text,
		dir: "auto" as const,
		required: shape.required,
		minLength: shape.minLength,
		maxLength: shape.maxLength,
		disabled: readOnly,
		description: shape.description,
	};
	return shape.multiline ? (
		<InputArea {...common} rows={3} onChange={(event) => onChange(event.target.value)} />
	) : (
		<Input {...common} onChange={(event) => onChange(event.target.value)} />
	);
}

function RichTextNode({ id, label, shape, value, onChange, readOnly }: NodeProps<"richText">) {
	const { t } = useLingui();
	if (typeof value === "string") {
		return (
			<InputArea
				id={id}
				label={wrapping(label)}
				value={value}
				dir="auto"
				rows={4}
				disabled={readOnly}
				description={shape.description}
				onChange={(event) => onChange(event.target.value)}
			/>
		);
	}
	const labelId = `${id}-label`;
	return (
		<div id={id} className="grid min-w-0 gap-2">
			<Label>
				<span id={labelId}>{label}</span>
			</Label>
			<Description id={`${id}-description`} text={shape.description} />
			<PortableTextEditor
				value={Array.isArray(value) ? value : []}
				onChange={onChange}
				placeholder={t`Start writing`}
				aria-labelledby={labelId}
				editable={!readOnly}
				className="bg-kumo-control [--emdash-editor-surface:var(--color-kumo-control)]"
			/>
		</div>
	);
}

function ImageNode({ id, label, shape, value, onChange }: NodeProps<"image">) {
	const current =
		isJsonRecord(value) && typeof value.id === "string"
			? (value as unknown as ImageFieldValue)
			: typeof value === "string" && value
				? value
				: undefined;
	return (
		<div className="min-w-0 [&_img]:min-w-0 [&_img]:max-w-full">
			<ImageFieldRenderer
				id={id}
				label={label}
				description={shape.description}
				value={current}
				required={shape.required}
				onChange={(next) => {
					if (shape.format === "url") onChange(next ? (mediaDisplayUrl(next) ?? null) : null);
					else onChange(next);
				}}
			/>
		</div>
	);
}

function LinkNode({ id, label, shape, value, onChange, readOnly }: NodeProps<"link">) {
	const { t } = useLingui();
	const record = isJsonRecord(value) ? value : null;
	const href = record
		? typeof record.href === "string"
			? record.href
			: ""
		: typeof value === "string"
			? value
			: "";
	const linkText = record && typeof record.label === "string" ? record.label : "";
	const update = (nextHref: string, nextText: string) => {
		if (!record && !nextText) {
			onChange(nextHref || null);
			return;
		}
		const next: Record<string, unknown> = { ...record, href: nextHref };
		if (nextText) next.label = nextText;
		else delete next.label;
		onChange(next);
	};
	return (
		<fieldset id={id} className="@container grid min-w-0 gap-2">
			<legend className="mb-2 text-base font-medium text-kumo-default [overflow-wrap:anywhere]">
				{label}
			</legend>
			<Description id={`${id}-description`} text={shape.description} />
			<div className="grid min-w-0 gap-2 @md:grid-cols-2">
				<Input
					id={`${id}.href`}
					label={t`URL`}
					type="url"
					dir="ltr"
					placeholder="https://"
					value={href}
					required={shape.required}
					disabled={readOnly}
					onChange={(event) => update(event.target.value, linkText)}
				/>
				<Input
					id={`${id}.label`}
					label={t`Link text`}
					dir="auto"
					value={linkText}
					disabled={readOnly}
					onChange={(event) => update(href, event.target.value)}
				/>
			</div>
		</fieldset>
	);
}

function NumberNode({ id, label, shape, value, onChange, readOnly }: NodeProps<"number">) {
	return (
		<Input
			id={id}
			label={wrapping(label)}
			type="number"
			value={typeof value === "number" ? String(value) : ""}
			step={shape.integer ? "1" : "any"}
			min={shape.min}
			max={shape.max}
			required={shape.required}
			disabled={readOnly}
			description={shape.description}
			onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
		/>
	);
}

function BooleanNode({ id, label, shape, value, onChange, readOnly }: NodeProps<"boolean">) {
	return (
		<div className="grid min-w-0 gap-1">
			<Switch
				id={id}
				checked={value === true}
				disabled={readOnly}
				onCheckedChange={(checked) => onChange(checked)}
				label={<span className="text-base">{label}</span>}
			/>
			<Description id={`${id}-description`} text={shape.description} />
		</div>
	);
}
