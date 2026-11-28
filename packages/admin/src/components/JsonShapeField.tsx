/**
 * A form for a `json` field that declares a shape. Each change writes the
 * whole value back, keeping keys the shape does not declare.
 */

import { Button, Input, InputArea, Label, Switch } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, Plus, Trash } from "@phosphor-icons/react";
import * as React from "react";

import {
	emptyJsonShapeValue,
	humanizeJsonKey,
	isJsonRecord,
	jsonItemSummary,
	type JsonShape,
} from "../lib/json-shape.js";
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
	/** A list item's header already names it, so an object item draws no legend of its own. */
	labelledBy?: string;
}

function Description({ id, text }: { id: string; text?: string }) {
	if (!text) return null;
	return (
		<p id={id} className="text-xs leading-4 text-kumo-subtle">
			{text}
		</p>
	);
}

function ShapeNode(props: ShapeNodeProps) {
	const { shape } = props;
	switch (shape.type) {
		case "object":
			return <ObjectNode {...props} shape={shape} />;
		case "list":
			return <ListNode {...props} shape={shape} />;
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

/** A value of the wrong kind for its shape is shown as JSON, so a save never drops it unseen. */
function MismatchNode({
	id,
	label,
	value,
	onChange,
	readOnly,
}: Omit<ShapeNodeProps, "shape" | "depth">) {
	const { t } = useLingui();
	const [text, setText] = React.useState(() => JSON.stringify(value, null, 2));
	const [invalid, setInvalid] = React.useState(false);
	return (
		<div className="grid gap-1">
			<InputArea
				id={id}
				dir="ltr"
				label={label}
				value={text}
				rows={4}
				disabled={readOnly}
				className="font-mono text-base"
				onChange={(event) => setText(event.target.value)}
				onBlur={() => {
					try {
						onChange(JSON.parse(text));
						setInvalid(false);
					} catch {
						setInvalid(true);
					}
				}}
			/>
			<p className="text-xs leading-4 text-kumo-subtle">
				{t`This value does not match the structure defined for it, so it is shown as JSON.`}
			</p>
			{invalid && <p className="text-xs leading-4 text-kumo-danger">{t`Invalid JSON`}</p>}
		</div>
	);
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
	if (value != null && !isJsonRecord(value)) {
		return (
			<MismatchNode id={id} label={label} value={value} onChange={onChange} readOnly={readOnly} />
		);
	}
	const record = isJsonRecord(value) ? value : {};
	const legendId = `${id}-legend`;
	const descriptionId = `${id}-description`;
	const members = shape.fields.map((member) => (
		<ShapeNode
			key={member.key}
			id={`${id}.${member.key}`}
			label={member.label ?? humanizeJsonKey(member.key)}
			shape={member}
			value={record[member.key]}
			onChange={(next) => onChange({ ...record, [member.key]: next })}
			readOnly={readOnly}
			depth={depth + 1}
		/>
	));
	if (labelledBy) {
		return (
			<div id={id} role="group" aria-labelledby={labelledBy} className="grid gap-4">
				<Description id={descriptionId} text={shape.description} />
				{members}
			</div>
		);
	}
	if (depth === 0) {
		return (
			<div id={id} role="group" aria-labelledby={legendId} className="grid gap-4">
				<Label>
					<span id={legendId}>{label}</span>
				</Label>
				<Description id={descriptionId} text={shape.description} />
				{members}
			</div>
		);
	}
	return (
		<fieldset id={id} className="grid gap-4 rounded-lg border border-kumo-line p-3">
			<legend className="px-1 text-base font-medium text-kumo-default">{label}</legend>
			<Description id={descriptionId} text={shape.description} />
			{members}
		</fieldset>
	);
}

function ListNode({ id, label, shape, value, onChange, readOnly, depth }: NodeProps<"list">) {
	const { t } = useLingui();
	const keys = React.useRef<string[]>([]);
	const nextKey = React.useRef(0);
	if (value != null && !Array.isArray(value)) {
		return (
			<MismatchNode id={id} label={label} value={value} onChange={onChange} readOnly={readOnly} />
		);
	}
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
		<div id={id} role="group" aria-labelledby={labelId} className="grid gap-2">
			<div className="flex items-center justify-between gap-2">
				<span id={labelId} className="text-base font-medium text-kumo-default">
					{label}
				</span>
				{canAdd && (
					<Button
						variant="outline"
						size="sm"
						icon={<Plus />}
						onClick={() => {
							keys.current = [...keys.current, `item-${nextKey.current++}`];
							onChange([...items, emptyJsonShapeValue(shape.items)]);
						}}
					>
						{t`Add item`}
					</Button>
				)}
			</div>
			<Description id={`${id}-description`} text={shape.description} />
			{items.length === 0 ? (
				<p className="rounded-lg border-2 border-dashed p-4 text-center text-xs leading-4 text-kumo-subtle">
					{t`No items yet`}
				</p>
			) : (
				<ol className="grid gap-2">
					{items.map((item, index) => {
						const position = index + 1;
						const summary = jsonItemSummary(shape.items, item);
						const itemLabel = summary ? t`Item ${position}: ${summary}` : t`Item ${position}`;
						return (
							<li key={keys.current[index]} className="rounded-lg border bg-kumo-base">
								<div className="flex items-center gap-1 border-b px-3 py-1.5">
									<span
										id={`${id}.${index}-label`}
										className="flex-1 truncate text-sm font-medium"
										dir="auto"
									>
										{itemLabel}
									</span>
									{!readOnly && (
										<>
											<Button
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
												variant="ghost"
												shape="square"
												size="sm"
												disabled={index === items.length - 1}
												aria-label={t`Move item ${position} down`}
												onClick={() => move(index, index + 1)}
											>
												<ArrowDown className="h-3.5 w-3.5" />
											</Button>
										</>
									)}
									{canRemove && (
										<Button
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
								</div>
								<div className="grid gap-3 p-3">
									<ShapeNode
										id={`${id}.${index}`}
										label={shape.items.label ?? itemLabel}
										shape={shape.items}
										value={item}
										onChange={(next) => onChange(items.map((old, i) => (i === index ? next : old)))}
										readOnly={readOnly}
										depth={depth + 1}
										labelledBy={`${id}.${index}-label`}
									/>
								</div>
							</li>
						);
					})}
				</ol>
			)}
		</div>
	);
}

function TextNode({ id, label, shape, value, onChange, readOnly }: NodeProps<"text">) {
	if (value != null && typeof value !== "string" && typeof value !== "number") {
		return (
			<MismatchNode id={id} label={label} value={value} onChange={onChange} readOnly={readOnly} />
		);
	}
	const text = typeof value === "string" ? value : value == null ? "" : String(value);
	const common = {
		id,
		label,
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
				label={label}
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
		<div id={id} className="grid gap-2">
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
		<fieldset id={id} className="grid gap-2">
			<legend className="mb-2 text-base font-medium text-kumo-default">{label}</legend>
			<Description id={`${id}-description`} text={shape.description} />
			<div className="grid gap-2 sm:grid-cols-2">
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
			label={label}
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
		<div className="grid gap-1">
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
