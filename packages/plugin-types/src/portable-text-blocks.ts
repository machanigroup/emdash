/**
 * Validation for `admin.portableTextBlocks` in a plugin bundle's manifest.
 *
 * A bundle reaches a site without a CMS release, so its block declarations
 * are data only: a namespaced type, labels, and Block Kit form fields. Every
 * object is strict, so a declaration carrying anything else (a component, a
 * module specifier, an options route) is rejected rather than dropped.
 */

import { z } from "zod";

/** A company's slug, as a plugin declares it in `admin.company`, for example `tresa`. */
export const PLUGIN_COMPANY_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

export const pluginCompanySchema = z
	.string()
	.regex(PLUGIN_COMPANY_PATTERN, 'A company is a lowercase slug, for example "tresa"');

/** `<company>.<block>`, for example `tresa.vehicle_spec`. */
export const PORTABLE_TEXT_BLOCK_TYPE_PATTERN = /^[a-z][a-z0-9-]{0,31}\.[a-z][a-z0-9_]{0,63}$/;

const MAX_BLOCKS = 32;
const MAX_FIELDS = 32;
const MAX_OPTIONS = 100;

const actionIdSchema = z
	.string()
	.regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, "Field ids must be letters, digits and underscores");
const labelSchema = z.string().trim().min(1).max(120);
const textSchema = z.string().max(500);
const optionsSchema = z
	.array(z.object({ label: labelSchema, value: z.string().max(200) }).strict())
	.min(1)
	.max(MAX_OPTIONS);

const textInput = z
	.object({
		type: z.literal("text_input"),
		action_id: actionIdSchema,
		label: labelSchema,
		placeholder: textSchema.optional(),
		initial_value: z.string().max(10_000).optional(),
		multiline: z.boolean().optional(),
	})
	.strict();
const numberInput = z
	.object({
		type: z.literal("number_input"),
		action_id: actionIdSchema,
		label: labelSchema,
		initial_value: z.number().optional(),
		min: z.number().optional(),
		max: z.number().optional(),
	})
	.strict();
const select = z
	.object({
		type: z.literal("select"),
		action_id: actionIdSchema,
		label: labelSchema,
		options: optionsSchema,
		initial_value: z.string().optional(),
	})
	.strict();
const toggle = z
	.object({
		type: z.literal("toggle"),
		action_id: actionIdSchema,
		label: labelSchema,
		description: textSchema.optional(),
		initial_value: z.boolean().optional(),
	})
	.strict();
const checkbox = z
	.object({
		type: z.literal("checkbox"),
		action_id: actionIdSchema,
		label: labelSchema,
		options: optionsSchema,
		initial_value: z.array(z.string()).optional(),
	})
	.strict();
const dateInput = z
	.object({
		type: z.literal("date_input"),
		action_id: actionIdSchema,
		label: labelSchema,
		initial_value: z.string().optional(),
		placeholder: textSchema.optional(),
	})
	.strict();
const combobox = z
	.object({
		type: z.literal("combobox"),
		action_id: actionIdSchema,
		label: labelSchema,
		options: optionsSchema,
		initial_value: z.string().optional(),
		placeholder: textSchema.optional(),
	})
	.strict();
const radio = z
	.object({
		type: z.literal("radio"),
		action_id: actionIdSchema,
		label: labelSchema,
		options: optionsSchema,
		initial_value: z.string().optional(),
	})
	.strict();
const mediaPicker = z
	.object({
		type: z.literal("media_picker"),
		action_id: actionIdSchema,
		label: labelSchema,
		mime_type_filter: z
			.string()
			.regex(/^[a-z]+\/[a-z0-9.+-]*$/)
			.optional(),
		initial_value: z.string().optional(),
		placeholder: textSchema.optional(),
	})
	.strict();

const repeaterSubField = z.discriminatedUnion("type", [
	textInput,
	numberInput,
	select,
	toggle,
	mediaPicker,
]);

const repeater = z
	.object({
		type: z.literal("repeater"),
		action_id: actionIdSchema,
		label: labelSchema,
		item_label: labelSchema.optional(),
		fields: z.array(repeaterSubField).min(1).max(MAX_FIELDS),
		min_items: z.number().int().min(0).optional(),
		max_items: z.number().int().min(1).optional(),
		initial_value: z.array(z.record(z.string(), z.unknown())).optional(),
	})
	.strict();

/** The Block Kit form fields a block may declare. Buttons and secrets aren't block content. */
export const portableTextBlockFieldSchema = z.discriminatedUnion("type", [
	textInput,
	numberInput,
	select,
	toggle,
	checkbox,
	dateInput,
	combobox,
	radio,
	mediaPicker,
	repeater,
]);

function uniqueIds(
	fields: readonly { action_id: string; fields?: readonly { action_id: string }[] }[],
	ctx: z.RefinementCtx,
	path: (string | number)[],
): void {
	const seen = new Set<string>();
	for (const [index, field] of fields.entries()) {
		if (seen.has(field.action_id)) {
			ctx.addIssue({
				code: "custom",
				message: `Duplicate field id "${field.action_id}"`,
				path: [...path, index, "action_id"],
			});
		}
		seen.add(field.action_id);
		if (field.fields) uniqueIds(field.fields, ctx, [...path, index, "fields"]);
	}
}

export const portableTextBlockSchema = z
	.object({
		type: z
			.string()
			.regex(
				PORTABLE_TEXT_BLOCK_TYPE_PATTERN,
				'Block types must be namespaced as "<company>.<block>", for example "tresa.vehicle_spec"',
			),
		label: labelSchema,
		icon: z
			.string()
			.regex(/^[a-z][a-z0-9-]{0,39}$/)
			.optional(),
		description: textSchema.optional(),
		placeholder: textSchema.optional(),
		category: z.string().trim().min(1).max(40).optional(),
		fields: z.array(portableTextBlockFieldSchema).max(MAX_FIELDS).optional(),
	})
	.strict()
	.superRefine((block, ctx) => {
		if (block.fields) uniqueIds(block.fields, ctx, ["fields"]);
	});

export const portableTextBlocksSchema = z
	.array(portableTextBlockSchema)
	.max(MAX_BLOCKS)
	.superRefine((blocks, ctx) => {
		const seen = new Set<string>();
		for (const [index, block] of blocks.entries()) {
			if (seen.has(block.type)) {
				ctx.addIssue({
					code: "custom",
					message: `Duplicate block type "${block.type}"`,
					path: [index, "type"],
				});
			}
			seen.add(block.type);
		}
	});

export type PortableTextBlockDeclaration = z.infer<typeof portableTextBlockSchema>;

/** An admin config's blocks and company, checked together. */
export const portableTextBlocksAdminSchema = z
	.object({
		company: pluginCompanySchema.optional(),
		portableTextBlocks: portableTextBlocksSchema.optional(),
	})
	.superRefine((admin, ctx) => checkPortableTextBlockCompany(admin, ctx));

/**
 * Checks an admin config's blocks against the company it declares: a plugin
 * with blocks must name its company, and every block type must start with it.
 */
export function checkPortableTextBlockCompany(
	admin: { company?: string; portableTextBlocks?: readonly { type: string }[] },
	ctx: z.RefinementCtx,
	path: (string | number)[] = [],
): void {
	const blocks = admin.portableTextBlocks ?? [];
	if (blocks.length === 0) return;
	if (!admin.company) {
		ctx.addIssue({
			code: "custom",
			message: 'A plugin with portableTextBlocks must declare its company in "company"',
			path: [...path, "company"],
		});
		return;
	}
	for (const [index, block] of blocks.entries()) {
		if (!block.type.startsWith(`${admin.company}.`)) {
			ctx.addIssue({
				code: "custom",
				message: `Block type "${block.type}" must start with the plugin's company, "${admin.company}."`,
				path: [...path, "portableTextBlocks", index, "type"],
			});
		}
	}
}
