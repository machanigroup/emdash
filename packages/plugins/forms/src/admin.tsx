/**
 * Forms Plugin - Admin UI
 *
 * React components for the forms admin pages and dashboard widget.
 * Communicates with the plugin's API routes via fetch.
 */

import {
	Badge,
	Button,
	Checkbox,
	DropdownMenu,
	Input,
	InputArea,
	Loader,
	Select,
} from "@cloudflare/kumo";
import type { MessageDescriptor } from "@lingui/core";
import { LinguiContext } from "@lingui/react";
import {
	Plus,
	Trash,
	Copy,
	Pause,
	Play,
	PencilSimple,
	DotsThree,
	Star as StarIcon,
	Eye,
	DownloadSimple,
	Envelope,
	ListBullets,
	ArrowLeft,
	ArrowUp,
	ArrowDown,
} from "@phosphor-icons/react";
import type { PluginAdminExports } from "emdash";
import { apiFetch as baseFetch, getErrorMessage, parseApiResponse } from "emdash/plugin-utils";
import * as React from "react";

import {
	FORMS_LOAD_FAILED,
	SUBMISSIONS_LOAD_FAILED,
	formsLoadError,
	submissionsLoadError,
	writeError,
} from "./admin-errors.js";
import type { FieldCondition } from "./types.js";

// =============================================================================
// Constants
// =============================================================================

const API = "/_emdash/api/plugins/emdash-forms";

const NON_ALNUM_PATTERN = /[^a-z0-9]+/g;
const LEADING_TRAILING_SEP = /^-|-$/g;
const LEADING_UNDERSCORE_TRIM = /^_|_$/g;
const LEADING_DIGIT = /^(\d)/;

// =============================================================================
// API Helpers
// =============================================================================

/** POST to a forms plugin API route with CSRF header. */
function apiFetch(route: string, body?: unknown): Promise<Response> {
	return baseFetch(`${API}/${route}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body ?? {}),
	});
}

/**
 * POST a write route. On a non-ok response or a thrown error, reports a message
 * through `onError` (403 becomes a permission message) and returns null.
 */
async function apiWrite(
	route: string,
	body: unknown,
	fallback: MessageDescriptor,
	onError: (message: ErrorText) => void,
): Promise<Response | null> {
	onError("");
	try {
		const res = await apiFetch(route, body);
		if (res.ok) return res;
		onError(writeError(res, fallback));
	} catch {
		onError(fallback);
	}
	return null;
}

// =============================================================================
// Types (mirrors plugin types, kept minimal for admin use)
// =============================================================================

interface FormItem {
	id: string;
	name: string;
	slug: string;
	status: "active" | "paused";
	submissionCount: number;
	lastSubmissionAt: string | null;
	createdAt: string;
	updatedAt: string;
	pages: FormPage[];
	settings: FormSettings;
}

interface FormPage {
	title?: string;
	fields: FormField[];
}

interface FormField {
	id: string;
	type: string;
	label: string;
	name: string;
	placeholder?: string;
	helpText?: string;
	required: boolean;
	validation?: Record<string, unknown>;
	options?: Array<{ label: string; value: string }>;
	defaultValue?: string;
	condition?: FieldCondition;
	width: "full" | "half";
}

interface EditorField extends FormField {
	conditionFieldId?: string;
}

interface FormSettings {
	confirmationMessage: string;
	redirectUrl?: string;
	notifyEmails: string[];
	digestEnabled: boolean;
	digestHour: number;
	autoresponder?: { subject: string; body: string } | null;
	webhookUrl?: string;
	retentionDays: number;
	spamProtection: "none" | "honeypot" | "turnstile";
	submitLabel: string;
}

interface SubmissionItem {
	id: string;
	formId: string;
	data: Record<string, unknown>;
	status: "new" | "read" | "archived";
	starred: boolean;
	notes?: string;
	createdAt: string;
	meta: {
		country: string | null;
	};
}

// =============================================================================
// Shared Helpers
// =============================================================================

function EmptyState({
	icon: Icon,
	title,
	description,
	action,
}: {
	icon: React.ElementType;
	title: string;
	description: string;
	action?: React.ReactNode;
}) {
	return (
		<div className="flex flex-col items-center justify-center py-16 text-center">
			<Icon className="h-10 w-10 text-kumo-subtle mb-3" />
			<h3 className="font-medium text-kumo-subtle">{title}</h3>
			<p className="text-sm text-kumo-subtle mt-1 max-w-sm">{description}</p>
			{action && <div className="mt-4">{action}</div>}
		</div>
	);
}

/** A page's title, description and actions, laid out like EmDash's own pages. */
function PageHeader({
	title,
	description,
	actions,
	back,
}: {
	title: string;
	description?: React.ReactNode;
	actions?: React.ReactNode;
	back?: React.ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-start justify-between gap-3">
			<div className="flex min-w-0 items-start gap-2">
				{back}
				<div className="min-w-0">
					<h1 className="text-2xl leading-tight font-semibold text-balance wrap-anywhere">
						{title}
					</h1>
					{description && (
						<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty wrap-anywhere text-kumo-subtle">
							{description}
						</p>
					)}
				</div>
			</div>
			{actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
		</div>
	);
}

const TABLE_TRAY = "@container overflow-hidden rounded-xl border border-kumo-line bg-kumo-base";
const TH = "px-4 py-3 text-start font-normal whitespace-nowrap text-kumo-subtle";
const TD = "px-4 py-3 align-middle";

function formatDate(iso: string): string {
	return new Date(iso).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

function formatDateTime(iso: string): string {
	return new Date(iso).toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

const PLURAL_OTHER_PATTERN = /\{(\w+), plural, .*other \{([^{}]*)\}\}/g;
const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

/** A message that is either already text (from the server) or a Lingui descriptor to translate. */
type ErrorText = MessageDescriptor | string;

/** A placeholder's value as text; anything other than a string, number or boolean fills in as empty. */
function fillValue(value: unknown): string {
	return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
		? String(value)
		: "";
}

/** English fallback for hosts without a Lingui context: fills placeholders and uses the "other" plural form. */
function formatFallback({ message, values }: MessageDescriptor): string {
	const vars = values ?? {};
	return (message ?? "")
		.replace(PLURAL_OTHER_PATTERN, (_match, name: string, other: string) =>
			other.replace("#", fillValue(vars[name])),
		)
		.replace(PLACEHOLDER_PATTERN, (_match, name: string) => fillValue(vars[name]));
}

/**
 * Translates the plugin's strings with the host admin's Lingui catalog. Messages use
 * Lingui's generated ids, so strings shared with EmDash's own screens reuse their translations.
 */
function usePluginI18n() {
	// Older hosts may load a separate Lingui context for plugin source.
	const i18n = React.useContext(LinguiContext)?.i18n;
	return React.useMemo(() => {
		const translate = (descriptor: MessageDescriptor): string =>
			i18n ? i18n._(descriptor) : formatFallback(descriptor);
		return {
			_: translate,
			show: (text: ErrorText): string => (typeof text === "string" ? text : translate(text)),
		};
	}, [i18n]);
}

function autoName(label: string): string {
	return label
		.toLowerCase()
		.replace(NON_ALNUM_PATTERN, "_")
		.replace(LEADING_UNDERSCORE_TRIM, "")
		.replace(LEADING_DIGIT, "_$1");
}

function autoSlugify(value: string): string {
	return value.toLowerCase().replace(NON_ALNUM_PATTERN, "-").replace(LEADING_TRAILING_SEP, "");
}

function stringifyValue(value: unknown): string {
	if (value == null) return "";
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return JSON.stringify(value);
}

// =============================================================================
// Forms List Page
// =============================================================================

function FormsListPage() {
	const i18n = usePluginI18n();
	const [forms, setForms] = React.useState<FormItem[]>([]);
	const [loading, setLoading] = React.useState(true);
	const [error, setError] = React.useState<ErrorText | null>(null);
	const [actionError, setActionError] = React.useState<ErrorText | null>(null);
	const [editingForm, setEditingForm] = React.useState<FormItem | null>(null);
	const [creating, setCreating] = React.useState(false);

	const loadForms = React.useCallback(async () => {
		try {
			const res = await apiFetch("forms/list");
			if (!res.ok) {
				setError(formsLoadError(res));
				return;
			}
			const data = await parseApiResponse<{ items: FormItem[] }>(res);
			setForms(data.items);
		} catch {
			setError(FORMS_LOAD_FAILED);
		} finally {
			setLoading(false);
		}
	}, []);

	React.useEffect(() => {
		void loadForms();
	}, [loadForms]);

	const handleToggleStatus = async (form: FormItem) => {
		const newStatus = form.status === "active" ? "paused" : "active";
		const res = await apiWrite(
			"forms/update",
			{ id: form.id, status: newStatus },
			/*i18n*/ { id: "bVfpd4", message: "Failed to update form" },
			setActionError,
		);
		if (res) await loadForms();
	};

	const handleDuplicate = async (form: FormItem) => {
		const res = await apiWrite(
			"forms/duplicate",
			{ id: form.id },
			/*i18n*/ { id: "GZWYuE", message: "Failed to duplicate form" },
			setActionError,
		);
		if (res) await loadForms();
	};

	const handleDelete = async (form: FormItem) => {
		if (
			!confirm(
				i18n._({
					id: "dhF9WO",
					message: 'Delete "{name}" and all its submissions?',
					values: { name: form.name },
				}),
			)
		)
			return;
		const res = await apiWrite(
			"forms/delete",
			{ id: form.id, deleteSubmissions: true },
			/*i18n*/ { id: "AB1bxU", message: "Failed to delete form" },
			setActionError,
		);
		if (res) await loadForms();
	};

	if (editingForm || creating) {
		return (
			<FormEditor
				form={editingForm}
				onSave={async () => {
					setEditingForm(null);
					setCreating(false);
					await loadForms();
				}}
				onCancel={() => {
					setEditingForm(null);
					setCreating(false);
				}}
			/>
		);
	}

	if (loading) {
		return (
			<div className="flex items-center justify-center py-16">
				<Loader />
			</div>
		);
	}

	if (error) {
		return (
			<div className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-4 text-sm text-kumo-danger">
				{i18n.show(error)}
			</div>
		);
	}

	return (
		<div className="@container space-y-6">
			<PageHeader
				title={i18n._({ id: "CiIFml", message: "Forms" })}
				description={i18n._({ id: "4UngCy", message: "Create and manage forms" })}
				actions={
					<Button icon={<Plus />} onClick={() => setCreating(true)}>
						{i18n._({ id: "u+L9YJ", message: "New Form" })}
					</Button>
				}
			/>

			{actionError && (
				<div
					role="alert"
					className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-4 text-sm text-kumo-danger"
				>
					{i18n.show(actionError)}
				</div>
			)}

			{forms.length === 0 ? (
				<EmptyState
					icon={ListBullets}
					title={i18n._({ id: "5gwDCX", message: "No forms yet" })}
					description={i18n._({
						id: "cFnka8",
						message: "Create your first form to start collecting submissions.",
					})}
					action={
						<Button icon={<Plus />} onClick={() => setCreating(true)}>
							{i18n._({ id: "SKIBv0", message: "Create Form" })}
						</Button>
					}
				/>
			) : (
				<div className={TABLE_TRAY}>
					<table className="w-full text-sm">
						<thead>
							<tr className="bg-kumo-elevated">
								<th className={TH}>{i18n._({ id: "6YtxFj", message: "Name" })}</th>
								<th className={`${TH} @max-2xl:hidden`}>
									{i18n._({ id: "L85WcV", message: "Slug" })}
								</th>
								<th className={`${TH} @max-md:hidden`}>
									{i18n._({ id: "uAQUqI", message: "Status" })}
								</th>
								<th className={`${TH} text-end @max-2xl:hidden`}>
									{i18n._({ id: "LdA9gy", message: "Submissions" })}
								</th>
								<th className={`${TH} @max-2xl:hidden`}>
									{i18n._({ id: "c/ECAC", message: "Last Submission" })}
								</th>
								<th className={`${TH} text-end`}>
									<span className="sr-only">{i18n._({ id: "7L01XJ", message: "Actions" })}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{forms.map((form) => (
								<tr key={form.id} className="border-t border-kumo-line hover:bg-kumo-tint">
									{/* w-full max-w-0: the name column takes the room that is left and never
									    grows to fit the one-line slug, so the table stays inside its tray */}
									<td className={`${TD} w-full max-w-0`}>
										<button
											type="button"
											className="block rounded-sm text-start font-medium wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand"
											onClick={() => setEditingForm(form)}
										>
											{form.name}
										</button>
										<span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-kumo-subtle @2xl:hidden">
											<code
												className="max-w-full truncate whitespace-nowrap font-mono text-xs"
												title={form.slug}
											>
												{form.slug}
											</code>
											<span className="@md:hidden">
												<Badge variant={form.status === "active" ? "success" : "warning"}>
													{form.status === "active"
														? i18n._({ id: "F6pfE9", message: "Active" })
														: i18n._({ id: "URAE3q", message: "Paused" })}
												</Badge>
											</span>
											<span>
												{i18n._({
													id: "YyLQAd",
													message: "{count, plural, one {# submission} other {# submissions}}",
													values: { count: form.submissionCount },
												})}{" "}
												·{" "}
												{form.lastSubmissionAt
													? formatDate(form.lastSubmissionAt)
													: i18n._({ id: "qqeAJM", message: "Never" })}
											</span>
										</span>
									</td>
									<td
										className={`${TD} max-w-56 truncate whitespace-nowrap font-mono text-xs text-kumo-subtle @max-2xl:hidden`}
										title={form.slug}
									>
										{form.slug}
									</td>
									<td className={`${TD} @max-md:hidden`}>
										<Badge variant={form.status === "active" ? "success" : "warning"}>
											{form.status === "active"
												? i18n._({ id: "F6pfE9", message: "Active" })
												: i18n._({ id: "URAE3q", message: "Paused" })}
										</Badge>
									</td>
									<td className={`${TD} text-end tabular-nums @max-2xl:hidden`}>
										{form.submissionCount}
									</td>
									<td className={`${TD} whitespace-nowrap text-kumo-subtle @max-2xl:hidden`}>
										{form.lastSubmissionAt
											? formatDate(form.lastSubmissionAt)
											: i18n._({ id: "qqeAJM", message: "Never" })}
									</td>
									<td className={`${TD} w-0`}>
										<DropdownMenu>
											<DropdownMenu.Trigger
												render={
													<Button
														type="button"
														variant="ghost"
														shape="square"
														icon={<DotsThree className="h-4 w-4" aria-hidden="true" />}
														aria-label={i18n._({
															id: "9KzqGV",
															message: "Actions for {name}",
															values: { name: form.name },
														})}
													/>
												}
											/>
											<DropdownMenu.Content align="end">
												<DropdownMenu.Item
													icon={<PencilSimple className="h-4 w-4" aria-hidden="true" />}
													onClick={() => setEditingForm(form)}
												>
													{i18n._({ id: "ePK91l", message: "Edit" })}
												</DropdownMenu.Item>
												<DropdownMenu.Item
													icon={
														form.status === "active" ? (
															<Pause className="h-4 w-4" aria-hidden="true" />
														) : (
															<Play className="h-4 w-4" aria-hidden="true" />
														)
													}
													onClick={() => void handleToggleStatus(form)}
												>
													{form.status === "active"
														? i18n._({ id: "IgrLD/", message: "Pause" })
														: i18n._({ id: "v39wLo", message: "Resume" })}
												</DropdownMenu.Item>
												<DropdownMenu.Item
													icon={<Copy className="h-4 w-4" aria-hidden="true" />}
													onClick={() => void handleDuplicate(form)}
												>
													{i18n._({ id: "euc6Ns", message: "Duplicate" })}
												</DropdownMenu.Item>
												<DropdownMenu.Separator />
												<DropdownMenu.Item
													variant="danger"
													icon={<Trash className="h-4 w-4" aria-hidden="true" />}
													onClick={() => void handleDelete(form)}
												>
													{i18n._({ id: "cnGeoo", message: "Delete" })}
												</DropdownMenu.Item>
											</DropdownMenu.Content>
										</DropdownMenu>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</div>
	);
}

// =============================================================================
// Form Editor (used for both create and edit)
// =============================================================================

const FIELD_TYPES = [
	"text",
	"email",
	"textarea",
	"number",
	"tel",
	"url",
	"date",
	"select",
	"radio",
	"checkbox",
	"checkbox-group",
	"file",
	"hidden",
] as const;

const FIELD_TYPE_LABELS: Record<string, MessageDescriptor> = {
	text: /*i18n*/ { id: "xeiujy", message: "Text" },
	email: /*i18n*/ { id: "O3oNi5", message: "Email" },
	textarea: /*i18n*/ { id: "g+zzQs", message: "Long text" },
	number: /*i18n*/ { id: "HptUxX", message: "Number" },
	tel: /*i18n*/ { id: "zmwvG2", message: "Phone" },
	url: /*i18n*/ { id: "IagCbF", message: "URL" },
	date: /*i18n*/ { id: "mYGY3B", message: "Date" },
	select: /*i18n*/ { id: "iKQcPM", message: "Dropdown" },
	radio: /*i18n*/ { id: "V+cKHO", message: "Radio buttons" },
	checkbox: /*i18n*/ { id: "G1XxbZ", message: "Checkbox" },
	"checkbox-group": /*i18n*/ { id: "SpabVf", message: "Checkboxes" },
	file: /*i18n*/ { id: "T4i0+p", message: "File upload" },
	hidden: /*i18n*/ { id: "D+zLDD", message: "Hidden" },
};

const SPAM_ITEMS = [
	{ label: /*i18n*/ { id: "EdQY6l", message: "None" }, value: "none" },
	{ label: /*i18n*/ { id: "SjEWSq", message: "Honeypot" }, value: "honeypot" },
	{ label: /*i18n*/ { id: "SQKjjo", message: "Turnstile" }, value: "turnstile" },
];

const WIDTH_ITEMS = [
	{ label: /*i18n*/ { id: "g2Tj8R", message: "Full" }, value: "full" },
	{ label: /*i18n*/ { id: "sWlMe7", message: "Half" }, value: "half" },
];

const STATUS_LABELS: Record<SubmissionItem["status"], MessageDescriptor> = {
	new: /*i18n*/ { id: "isRobC", message: "New" },
	read: /*i18n*/ { id: "cQlPDN", message: "Read" },
	archived: /*i18n*/ { id: "TdfEV7", message: "Archived" },
};

function FormEditor({
	form,
	onSave,
	onCancel,
}: {
	form: FormItem | null;
	onSave: () => void;
	onCancel: () => void;
}) {
	const i18n = usePluginI18n();
	const [name, setName] = React.useState(form?.name ?? "");
	const [slug, setSlug] = React.useState(form?.slug ?? "");
	const [fields, setFields] = React.useState<EditorField[]>(() => {
		const initialFields = form?.pages[0]?.fields ?? [];
		return initialFields.map((field) => ({
			...field,
			conditionFieldId: field.condition
				? initialFields.find((controller) => controller.name === field.condition?.field)?.id
				: undefined,
		}));
	});
	const [settings, setSettings] = React.useState<Partial<FormSettings>>(form?.settings ?? {});
	const [autoresponderEnabled, setAutoresponderEnabled] = React.useState(
		form?.settings.autoresponder != null,
	);
	const [autoresponderDraft, setAutoresponderDraft] = React.useState(
		form?.settings.autoresponder ?? { subject: "", body: "" },
	);
	const [saving, setSaving] = React.useState(false);
	const [error, setError] = React.useState<ErrorText | null>(null);
	const [turnstileStatus, setTurnstileStatus] = React.useState<{
		hasSiteKey: boolean;
		hasSecretKey: boolean;
	} | null>(null);

	const spamProtection = settings.spamProtection ?? "honeypot";

	React.useEffect(() => {
		if (spamProtection !== "turnstile") return;
		void (async () => {
			try {
				const res = await apiFetch("settings/turnstile-status");
				if (res.ok) {
					setTurnstileStatus(await parseApiResponse(res));
				}
			} catch {
				// ignore — warning just won't show
			}
		})();
	}, [spamProtection]);

	const isNew = !form;

	const handleNameChange = (value: string) => {
		setName(value);
		if (isNew) {
			setSlug(autoSlugify(value));
		}
	};

	const addField = () => {
		setFields((prev) => [
			...prev,
			{
				id: crypto.randomUUID(),
				type: "text",
				label: "",
				name: "",
				required: false,
				width: "full" as const,
			},
		]);
	};

	const updateField = (index: number, updates: Partial<EditorField>) => {
		setFields((prev) =>
			prev.map((field, i) => {
				const updated = i === index ? { ...field, ...updates } : field;
				if (
					updates.name !== undefined &&
					updated.condition &&
					updated.conditionFieldId === prev[index]?.id
				) {
					return { ...updated, condition: { ...updated.condition, field: updates.name } };
				}
				return updated;
			}),
		);
	};

	const removeField = (index: number) => {
		setFields((prev) =>
			prev
				.filter((_, i) => i !== index)
				.map((field) =>
					field.conditionFieldId === prev[index]?.id
						? { ...field, condition: undefined, conditionFieldId: undefined }
						: field,
				),
		);
	};

	const moveField = (index: number, direction: -1 | 1) => {
		const target = index + direction;
		if (target < 0 || target >= fields.length) return;
		setFields((prev) => {
			const next = [...prev];
			[next[index], next[target]] = [next[target]!, next[index]!];
			return next;
		});
	};

	const handleSave = async () => {
		if (!name.trim() || !slug.trim()) {
			setError(/*i18n*/ { id: "K1atiw", message: "Name and slug are required" });
			return;
		}
		if (fields.length === 0) {
			setError(/*i18n*/ { id: "rWAciq", message: "At least one field is required" });
			return;
		}
		for (const f of fields) {
			if (!f.label.trim() || !f.name.trim()) {
				setError(/*i18n*/ { id: "PhJs/l", message: "All fields must have a label and name" });
				return;
			}
		}

		if (
			autoresponderEnabled &&
			(!autoresponderDraft.subject.trim() || !autoresponderDraft.body.trim())
		) {
			setError(/*i18n*/ { id: "VxjFJ4", message: "Autoresponder subject and body are required" });
			return;
		}

		setSaving(true);
		setError(null);

		const savedSettings = {
			...settings,
			autoresponder: autoresponderEnabled ? autoresponderDraft : form ? null : undefined,
		};
		const savedFields = fields.map(({ conditionFieldId: _controllerId, ...field }) => field);
		const payload = form
			? {
					id: form.id,
					name,
					slug,
					pages: [{ fields: savedFields }],
					settings: savedSettings,
				}
			: {
					name,
					slug,
					pages: [{ fields: savedFields }],
					settings: {
						confirmationMessage: "Thank you for your submission.",
						notifyEmails: [],
						digestEnabled: false,
						digestHour: 9,
						retentionDays: 0,
						spamProtection: "honeypot",
						submitLabel: "Submit",
						...savedSettings,
					},
				};

		try {
			const route = form ? "forms/update" : "forms/create";
			const res = await apiFetch(route, payload);
			if (!res.ok) {
				setError(
					await getErrorMessage(res, i18n._({ id: "ckCX7Q", message: "Failed to save form" })),
				);
				return;
			}
			onSave();
		} catch {
			setError(/*i18n*/ { id: "ckCX7Q", message: "Failed to save form" });
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="@container space-y-6">
			<PageHeader
				title={
					form
						? i18n._({ id: "dVuW4v", message: "Edit Form" })
						: i18n._({ id: "u+L9YJ", message: "New Form" })
				}
				description={
					form
						? i18n._({ id: "7kzmXB", message: "Editing: {name}", values: { name: form.name } })
						: undefined
				}
				back={
					<Button
						variant="ghost"
						shape="square"
						onClick={onCancel}
						aria-label={i18n._({ id: "iH8pgl", message: "Back" })}
					>
						<ArrowLeft className="h-5 w-5 rtl:-scale-x-100" />
					</Button>
				}
			/>

			{error && (
				<div className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-3 text-sm text-kumo-danger">
					{i18n.show(error)}
				</div>
			)}

			{/* Name & Slug */}
			<div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
				<Input
					label={i18n._({ id: "6YtxFj", message: "Name" })}
					value={name}
					onChange={(e) => handleNameChange(e.target.value)}
					placeholder={i18n._({ id: "yIV1sM", message: "Contact Form" })}
				/>
				<Input
					label={i18n._({ id: "L85WcV", message: "Slug" })}
					value={slug}
					onChange={(e) => setSlug(e.target.value)}
					placeholder="contact-form"
				/>
			</div>

			{/* Fields */}
			<div>
				<div className="flex items-center justify-between mb-3">
					<h2 className="text-lg font-semibold">{i18n._({ id: "vF68cg", message: "Fields" })}</h2>
					<Button variant="outline" icon={<Plus />} onClick={addField}>
						{i18n._({ id: "DpV70M", message: "Add Field" })}
					</Button>
				</div>

				{fields.length === 0 ? (
					<div className="rounded-xl border border-dashed border-kumo-line p-8 text-center text-sm text-kumo-subtle">
						{i18n._({ id: "xfRhsl", message: 'No fields yet. Click "Add Field" to get started.' })}
					</div>
				) : (
					<div className="space-y-3">
						{fields.map((field, index) => (
							<FieldRow
								key={field.id}
								field={field}
								fields={fields}
								index={index}
								total={fields.length}
								onChange={(updates) => updateField(index, updates)}
								onRemove={() => removeField(index)}
								onMove={(dir) => moveField(index, dir)}
							/>
						))}
					</div>
				)}
			</div>

			{/* Settings */}
			<div>
				<h2 className="text-lg font-semibold mb-3">
					{i18n._({ id: "Tz0i8g", message: "Settings" })}
				</h2>
				<div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
					<Input
						label={i18n._({ id: "mg3VPY", message: "Confirmation Message" })}
						value={settings.confirmationMessage ?? "Thank you for your submission."}
						onChange={(e) =>
							setSettings((s) => ({
								...s,
								confirmationMessage: e.target.value,
							}))
						}
					/>
					<Input
						label={i18n._({ id: "2qW+kp", message: "Submit Button Label" })}
						value={settings.submitLabel ?? "Submit"}
						onChange={(e) => setSettings((s) => ({ ...s, submitLabel: e.target.value }))}
					/>
					<div>
						<Select
							label={i18n._({ id: "RF16o7", message: "Spam Protection" })}
							hideLabel={false}
							className="w-full min-w-0"
							value={spamProtection}
							onValueChange={(v) =>
								setSettings((s) => ({
									...s,
									spamProtection: (v ?? "honeypot") as FormSettings["spamProtection"],
								}))
							}
							items={SPAM_ITEMS.map((item) => ({ ...item, label: i18n._(item.label) }))}
						/>
					</div>
					{spamProtection === "turnstile" &&
						turnstileStatus &&
						(!turnstileStatus.hasSiteKey || !turnstileStatus.hasSecretKey) && (
							<div className="col-span-2 rounded-lg border border-yellow-500/50 bg-yellow-500/5 p-3 text-sm text-yellow-200">
								{!turnstileStatus.hasSiteKey && !turnstileStatus.hasSecretKey
									? i18n._({
											id: "tRMIEC",
											message:
												"Turnstile requires a site key and secret key. Neither is configured. Set them in the plugin settings.",
										})
									: !turnstileStatus.hasSiteKey
										? i18n._({
												id: "JRm2sB",
												message:
													"Turnstile requires a site key and secret key. Site key is missing. Set them in the plugin settings.",
											})
										: i18n._({
												id: "+JAyHS",
												message:
													"Turnstile requires a site key and secret key. Secret key is missing. Set them in the plugin settings.",
											})}
							</div>
						)}
					<Input
						label={i18n._({ id: "yOTVVa", message: "Retention (days, 0 = forever)" })}
						type="number"
						value={String(settings.retentionDays ?? 0)}
						onChange={(e) =>
							setSettings((s) => ({
								...s,
								retentionDays: parseInt(e.target.value) || 0,
							}))
						}
					/>
					<Checkbox
						label={i18n._({ id: "Wu0ySV", message: "Daily digest" })}
						checked={settings.digestEnabled ?? false}
						onCheckedChange={(checked) => setSettings((s) => ({ ...s, digestEnabled: checked }))}
					/>
					{settings.digestEnabled && (
						<Select
							label={i18n._({ id: "a0ovRL", message: "Digest hour (UTC)" })}
							hideLabel={false}
							value={String(settings.digestHour ?? 9)}
							onValueChange={(v) => setSettings((s) => ({ ...s, digestHour: Number(v ?? 9) }))}
							items={Array.from({ length: 24 }, (_, hour) => ({
								label: `${String(hour).padStart(2, "0")}:00`,
								value: String(hour),
							}))}
						/>
					)}
					<p className="col-span-2 text-sm text-kumo-subtle">
						{i18n._({
							id: "Ug3toe",
							message:
								"Send a daily summary to the notification recipients instead of an email for each submission. Email must be configured.",
						})}
					</p>
					<div className="col-span-2 space-y-3">
						<Checkbox
							label={i18n._({ id: "tVCFV4", message: "Send an autoresponder" })}
							checked={autoresponderEnabled}
							onCheckedChange={setAutoresponderEnabled}
						/>
						<p className="text-sm text-kumo-subtle">
							{i18n._({
								id: "Izg5Kh",
								message:
									"Send a reply to the first email field in the form. Email must be configured.",
							})}
						</p>
						{autoresponderEnabled && (
							<>
								<Input
									label={i18n._({ id: "TEvtqj", message: "Autoresponder subject" })}
									value={autoresponderDraft.subject}
									onChange={(e) =>
										setAutoresponderDraft((draft) => ({ ...draft, subject: e.target.value }))
									}
								/>
								<InputArea
									label={i18n._({ id: "nIQ2gJ", message: "Autoresponder body" })}
									value={autoresponderDraft.body}
									onChange={(e) =>
										setAutoresponderDraft((draft) => ({ ...draft, body: e.target.value }))
									}
								/>
							</>
						)}
					</div>
					<div className="col-span-2">
						<Input
							label={i18n._({ id: "/9Xbg+", message: "Webhook URL (optional)" })}
							type="url"
							value={settings.webhookUrl ?? ""}
							onChange={(e) => setSettings((s) => ({ ...s, webhookUrl: e.target.value }))}
						/>
					</div>
					<div className="col-span-2">
						<Input
							label={i18n._({ id: "hHrp76", message: "Redirect URL (optional)" })}
							type="url"
							value={settings.redirectUrl ?? ""}
							onChange={(e) => setSettings((s) => ({ ...s, redirectUrl: e.target.value }))}
							placeholder="https://example.com/thank-you"
						/>
					</div>
				</div>
			</div>

			{/* Actions */}
			<div className="flex items-center gap-3 pt-4 border-t">
				<Button onClick={() => void handleSave()} disabled={saving}>
					{saving && <Loader />}
					{form
						? i18n._({ id: "IUwGEM", message: "Save Changes" })
						: i18n._({ id: "SKIBv0", message: "Create Form" })}
				</Button>
				<Button variant="outline" onClick={onCancel}>
					{i18n._({ id: "dEgA5A", message: "Cancel" })}
				</Button>
			</div>
		</div>
	);
}

// =============================================================================
// Field Row (inline field editor within FormEditor)
// =============================================================================

function FieldRow({
	field,
	fields,
	index,
	total,
	onChange,
	onRemove,
	onMove,
}: {
	field: EditorField;
	fields: EditorField[];
	index: number;
	total: number;
	onChange: (updates: Partial<EditorField>) => void;
	onRemove: () => void;
	onMove: (direction: -1 | 1) => void;
}) {
	const i18n = usePluginI18n();
	const conditionFields = fields.filter(
		(f) =>
			f.id !== field.id &&
			((f.name && !["checkbox-group", "file"].includes(f.type)) || f.id === field.conditionFieldId),
	);
	const conditionItems = [
		{ label: i18n._({ id: "Lz58MZ", message: "Always visible" }), value: "" },
		...conditionFields.map((f) => ({
			label: f.name
				? `${f.label} (${f.name})`
				: f.label || i18n._({ id: "MQkOli", message: "Unnamed field" }),
			value: `id:${f.id}`,
		})),
	];
	const conditionValue = field.conditionFieldId
		? `id:${field.conditionFieldId}`
		: field.condition
			? `name:${field.condition.field}`
			: "";
	if (field.condition && !conditionItems.some((item) => item.value === conditionValue)) {
		conditionItems.push({ label: field.condition.field, value: conditionValue });
	}
	const needsOptions = ["select", "radio", "checkbox-group"].includes(field.type);
	const fieldTypeItems = FIELD_TYPES.map((type) => {
		const label = FIELD_TYPE_LABELS[type];
		return { label: label ? i18n._(label) : type, value: type };
	});

	const handleLabelChange = (label: string) => {
		const updates: Partial<FormField> = { label };
		if (!field.name || field.name === autoName(field.label)) {
			updates.name = autoName(label);
		}
		onChange(updates);
	};

	return (
		<div className="space-y-3 rounded-xl border border-kumo-line bg-kumo-base p-4">
			<div className="flex items-center justify-between gap-2">
				<span className="text-sm font-medium text-kumo-subtle">
					{i18n._({ id: "z424T7", message: "Field {number}", values: { number: index + 1 } })}
				</span>
				<div className="flex items-center gap-0.5">
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						onClick={() => onMove(-1)}
						disabled={index === 0}
						aria-label={i18n._({ id: "QyioBP", message: "Move up" })}
					>
						<ArrowUp className="h-4 w-4" />
					</Button>
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						onClick={() => onMove(1)}
						disabled={index === total - 1}
						aria-label={i18n._({ id: "3Ib6FN", message: "Move down" })}
					>
						<ArrowDown className="h-4 w-4" />
					</Button>
					<Button
						variant="ghost"
						shape="square"
						size="sm"
						onClick={onRemove}
						aria-label={i18n._({ id: "t/YqKh", message: "Remove" })}
						className="text-kumo-danger"
					>
						<Trash className="h-4 w-4" />
					</Button>
				</div>
			</div>
			<div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
				<Input
					label={i18n._({ id: "87a/t/", message: "Label" })}
					value={field.label}
					onChange={(e) => handleLabelChange(e.target.value)}
				/>
				<Input
					label={i18n._({ id: "6YtxFj", message: "Name" })}
					value={field.name}
					onChange={(e) => onChange({ name: e.target.value })}
				/>
				<Select
					label={i18n._({ id: "+zy2Nq", message: "Type" })}
					hideLabel={false}
					className="w-full min-w-0"
					value={field.type}
					onValueChange={(v) => onChange({ type: v ?? "text" })}
					items={fieldTypeItems}
				/>
				<Select
					label={i18n._({ id: "aFWU1n", message: "Width" })}
					hideLabel={false}
					className="w-full min-w-0"
					value={field.width}
					onValueChange={(v) => onChange({ width: v ?? "full" })}
					items={WIDTH_ITEMS.map((item) => ({ ...item, label: i18n._(item.label) }))}
				/>
				{(["text", "email", "textarea", "number", "tel", "url"].includes(field.type) ||
					(field.type === "select" && field.required)) && (
					<Input
						label={i18n._({ id: "hx1ePY", message: "Placeholder" })}
						value={field.placeholder ?? ""}
						onChange={(e) => onChange({ placeholder: e.target.value })}
					/>
				)}
				{field.type !== "hidden" && (
					<Input
						label={i18n._({ id: "STfl/H", message: "Help text" })}
						value={field.helpText ?? ""}
						onChange={(e) => onChange({ helpText: e.target.value })}
					/>
				)}
				{!["checkbox", "checkbox-group", "file"].includes(field.type) && (
					<Input
						label={i18n._({ id: "TlEEts", message: "Default value" })}
						value={field.defaultValue ?? ""}
						onChange={(e) => onChange({ defaultValue: e.target.value })}
					/>
				)}
			</div>
			<Checkbox
				label={i18n._({ id: "TMLAx2", message: "Required" })}
				checked={field.required}
				onCheckedChange={(checked) => onChange({ required: checked })}
			/>
			<div className="grid grid-cols-1 gap-3 @xl:grid-cols-3">
				<Select
					label={i18n._({ id: "ugiyFN", message: "Show when field" })}
					hideLabel={false}
					className="w-full min-w-0"
					value={conditionValue}
					items={conditionItems}
					onValueChange={(value) => {
						if (!value) {
							onChange({ condition: undefined, conditionFieldId: undefined });
							return;
						}
						const controller = conditionFields.find((f) => `id:${f.id}` === value);
						if (!controller) return;
						onChange({
							conditionFieldId: controller.id,
							condition: {
								field: controller.name,
								op: field.condition?.op ?? "filled",
								value: field.condition?.value ?? "",
							},
						});
					}}
				/>
				{field.condition && (
					<>
						<Select
							label={i18n._({ id: "rJBlQI", message: "Condition operator" })}
							hideLabel={false}
							className="w-full min-w-0"
							value={field.condition.op}
							items={[
								{ label: i18n._({ id: "f9yJNM", message: "Equals" }), value: "eq" },
								{ label: i18n._({ id: "qY3sH6", message: "Does not equal" }), value: "neq" },
								{ label: i18n._({ id: "/4zTFA", message: "Is filled" }), value: "filled" },
								{ label: i18n._({ id: "Hte7bc", message: "Is empty" }), value: "empty" },
							]}
							onValueChange={(op) =>
								onChange({
									condition: { ...field.condition!, op: (op ?? "eq") as FieldCondition["op"] },
								})
							}
						/>
						{["eq", "neq"].includes(field.condition.op) && (
							<Input
								label={i18n._({ id: "u4Lqn6", message: "Condition value" })}
								value={field.condition.value ?? ""}
								onChange={(e) =>
									onChange({ condition: { ...field.condition!, value: e.target.value } })
								}
							/>
						)}
					</>
				)}
			</div>

			{needsOptions && (
				<OptionsEditor
					options={field.options ?? []}
					onChange={(options) => onChange({ options })}
				/>
			)}
		</div>
	);
}

function OptionsEditor({
	options,
	onChange,
}: {
	options: Array<{ label: string; value: string }>;
	onChange: (options: Array<{ label: string; value: string }>) => void;
}) {
	const i18n = usePluginI18n();
	const addOption = () => onChange([...options, { label: "", value: "" }]);
	const updateOption = (index: number, updates: Partial<{ label: string; value: string }>) => {
		const next = options.map((o, i) => {
			if (i !== index) return o;
			const updated = { ...o, ...updates };
			if (updates.label && (!o.value || o.value === autoName(o.label))) {
				updated.value = autoName(updates.label);
			}
			return updated;
		});
		onChange(next);
	};
	const removeOption = (index: number) => onChange(options.filter((_, i) => i !== index));

	return (
		<div className="space-y-2">
			<span className="text-sm font-medium">{i18n._({ id: "0zpgxV", message: "Options" })}</span>
			{options.map((opt, i) => (
				<div key={i} className="flex items-center gap-2">
					<Input
						className="min-w-0 flex-1"
						value={opt.label}
						onChange={(e) => updateOption(i, { label: e.target.value })}
						placeholder={i18n._({ id: "87a/t/", message: "Label" })}
						aria-label={i18n._({
							id: "tgPlbI",
							message: "Option {number} label",
							values: { number: i + 1 },
						})}
					/>
					<Input
						className="min-w-0 flex-1"
						value={opt.value}
						onChange={(e) => updateOption(i, { value: e.target.value })}
						placeholder={i18n._({ id: "50QwC8", message: "value" })}
						aria-label={i18n._({
							id: "yy/tT+",
							message: "Option {number} value",
							values: { number: i + 1 },
						})}
					/>
					<Button
						variant="ghost"
						shape="square"
						onClick={() => removeOption(i)}
						className="text-kumo-danger"
						aria-label={i18n._({ id: "00Lxnh", message: "Remove option" })}
					>
						<Trash className="h-3 w-3" />
					</Button>
				</div>
			))}
			<Button variant="ghost" size="sm" icon={<Plus />} onClick={addOption}>
				{i18n._({ id: "Dl5lVI", message: "Add option" })}
			</Button>
		</div>
	);
}

// =============================================================================
// Submissions Page
// =============================================================================

function latestSubmittedForm(forms: FormItem[]): FormItem | undefined {
	let latest: FormItem | undefined;
	for (const form of forms) {
		if (form.submissionCount === 0) continue;
		if (!latest || (form.lastSubmissionAt ?? "") > (latest.lastSubmissionAt ?? "")) {
			latest = form;
		}
	}
	return latest ?? forms[0];
}

function SubmissionsPage() {
	const i18n = usePluginI18n();
	const [forms, setForms] = React.useState<FormItem[]>([]);
	const [selectedFormId, setSelectedFormId] = React.useState<string>("");
	const [submissions, setSubmissions] = React.useState<SubmissionItem[]>([]);
	const [canManage, setCanManage] = React.useState(false);
	const [statusFilter, setStatusFilter] = React.useState<string>("");
	const [loading, setLoading] = React.useState(true);
	const [subsLoading, setSubsLoading] = React.useState(false);
	const [selectedSub, setSelectedSub] = React.useState<SubmissionItem | null>(null);
	const [error, setError] = React.useState<ErrorText | null>(null);
	const [subsError, setSubsError] = React.useState<ErrorText | null>(null);
	const [actionError, setActionError] = React.useState<ErrorText | null>(null);

	React.useEffect(() => {
		void (async () => {
			try {
				const res = await apiFetch("forms/list");
				if (!res.ok) {
					setError(formsLoadError(res));
					return;
				}
				const data = await parseApiResponse<{ items: FormItem[] }>(res);
				setForms(data.items);
				const initialForm = latestSubmittedForm(data.items);
				if (initialForm) {
					setSelectedFormId(initialForm.id);
				}
			} catch {
				setError(FORMS_LOAD_FAILED);
			} finally {
				setLoading(false);
			}
		})();
	}, []);

	React.useEffect(() => {
		if (!selectedFormId) return;
		let stale = false;
		setSubsLoading(true);
		setCanManage(false);
		setSubsError(null);
		setActionError(null);
		setSelectedSub(null);
		void (async () => {
			try {
				const body: Record<string, unknown> = {
					formId: selectedFormId,
					limit: 50,
				};
				if (statusFilter) body.status = statusFilter;
				const res = await apiFetch("submissions/list", body);
				if (stale) return;
				if (!res.ok) {
					setSubmissions([]);
					setSubsError(submissionsLoadError(res));
					return;
				}
				const data = await parseApiResponse<{
					items: SubmissionItem[];
					canManage?: boolean;
				}>(res);
				if (stale) return;
				setSubmissions(data.items);
				setCanManage(data.canManage === true);
			} catch {
				if (stale) return;
				setSubmissions([]);
				setSubsError(SUBMISSIONS_LOAD_FAILED);
			} finally {
				if (!stale) setSubsLoading(false);
			}
		})();
		return () => {
			stale = true;
		};
	}, [selectedFormId, statusFilter]);

	const handleToggleStar = async (sub: SubmissionItem) => {
		const res = await apiWrite(
			"submissions/update",
			{ id: sub.id, starred: !sub.starred },
			/*i18n*/ { id: "sH3BT9", message: "Failed to update submission" },
			setActionError,
		);
		if (res) {
			setSubmissions((prev) =>
				prev.map((s) => (s.id === sub.id ? { ...s, starred: !s.starred } : s)),
			);
			if (selectedSub?.id === sub.id) setSelectedSub({ ...selectedSub, starred: !sub.starred });
		}
	};

	const handleMarkRead = async (sub: SubmissionItem) => {
		const newStatus = sub.status === "new" ? "read" : sub.status === "read" ? "archived" : "new";
		const res = await apiWrite(
			"submissions/update",
			{ id: sub.id, status: newStatus },
			/*i18n*/ { id: "sH3BT9", message: "Failed to update submission" },
			setActionError,
		);
		if (res) {
			setSubmissions((prev) =>
				prev.map((s) => (s.id === sub.id ? { ...s, status: newStatus } : s)),
			);
			if (selectedSub?.id === sub.id) setSelectedSub({ ...selectedSub, status: newStatus });
		}
	};

	const handleDelete = async (sub: SubmissionItem) => {
		if (!confirm(i18n._({ id: "QkTGAA", message: "Delete this submission?" }))) return;
		const res = await apiWrite(
			"submissions/delete",
			{ id: sub.id },
			/*i18n*/ { id: "6XEmGy", message: "Failed to delete submission" },
			setActionError,
		);
		if (res) {
			setSubmissions((prev) => prev.filter((s) => s.id !== sub.id));
			if (selectedSub?.id === sub.id) setSelectedSub(null);
		}
	};

	const handleExport = async (format: "csv" | "json") => {
		if (!selectedFormId) return;
		const res = await apiWrite(
			"submissions/export",
			{ formId: selectedFormId, format },
			/*i18n*/ { id: "zfOJix", message: "Failed to export submissions" },
			setActionError,
		);
		if (!res) return;
		try {
			const data = await parseApiResponse<{ data: string; filename?: string }>(res);
			const blob = new Blob([format === "csv" ? data.data : JSON.stringify(data.data, null, 2)], {
				type: format === "csv" ? "text/csv" : "application/json",
			});
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = data.filename ?? `submissions.${format}`;
			a.click();
			URL.revokeObjectURL(url);
		} catch {
			setActionError(/*i18n*/ { id: "zfOJix", message: "Failed to export submissions" });
		}
	};

	if (loading) {
		return (
			<div className="flex items-center justify-center py-16">
				<Loader />
			</div>
		);
	}

	if (error) {
		return (
			<div className="space-y-6">
				<PageHeader title={i18n._({ id: "LdA9gy", message: "Submissions" })} />
				<div className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-4 text-sm text-kumo-danger">
					{i18n.show(error)}
				</div>
			</div>
		);
	}

	if (forms.length === 0) {
		return (
			<div className="space-y-6">
				<PageHeader title={i18n._({ id: "LdA9gy", message: "Submissions" })} />
				<EmptyState
					icon={Envelope}
					title={i18n._({ id: "5gwDCX", message: "No forms yet" })}
					description={i18n._({
						id: "Huq8wG",
						message: "Create a form first, then submissions will appear here.",
					})}
				/>
			</div>
		);
	}

	const selectedForm = forms.find((f) => f.id === selectedFormId);
	const formItems = forms.map((f) => ({ label: f.name, value: f.id }));
	const statusItems = [
		{ label: i18n._({ id: "jBtpMP", message: "All statuses" }), value: "all" },
		{ label: i18n._(STATUS_LABELS.new), value: "new" },
		{ label: i18n._(STATUS_LABELS.read), value: "read" },
		{ label: i18n._(STATUS_LABELS.archived), value: "archived" },
	];

	return (
		<div className="@container space-y-6">
			<PageHeader
				title={i18n._({ id: "LdA9gy", message: "Submissions" })}
				actions={
					canManage && (
						<DropdownMenu>
							<DropdownMenu.Trigger
								render={
									<Button
										variant="outline"
										icon={<DownloadSimple aria-hidden="true" />}
										disabled={submissions.length === 0}
									>
										{i18n._({ id: "GS+Mus", message: "Export" })}
									</Button>
								}
							/>
							<DropdownMenu.Content align="end">
								<DropdownMenu.Item onClick={() => void handleExport("csv")}>CSV</DropdownMenu.Item>
								<DropdownMenu.Item onClick={() => void handleExport("json")}>
									JSON
								</DropdownMenu.Item>
							</DropdownMenu.Content>
						</DropdownMenu>
					)
				}
			/>

			{actionError && (
				<div
					role="alert"
					className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-4 text-sm text-kumo-danger"
				>
					{i18n.show(actionError)}
				</div>
			)}

			{/* Filters */}
			<div className="flex flex-wrap items-center gap-3">
				<div className="w-full min-w-0 @xl:w-auto @xl:max-w-2xl @xl:flex-1">
					<Select
						className="w-full min-w-0"
						value={selectedFormId}
						onValueChange={(v) => setSelectedFormId(v ?? "")}
						items={formItems}
						aria-label={i18n._({ id: "+swMb1", message: "Select form" })}
					/>
				</div>
				<div className="w-40">
					<Select
						className="w-full min-w-0"
						value={statusFilter || "all"}
						onValueChange={(v) => setStatusFilter(!v || v === "all" ? "" : v)}
						items={statusItems}
						aria-label={i18n._({ id: "KwybLi", message: "Filter by status" })}
					/>
				</div>
				{selectedForm && (
					<span className="text-sm text-kumo-subtle">
						{i18n._({
							id: "PYD5ka",
							message: "{count} total",
							values: { count: selectedForm.submissionCount },
						})}
					</span>
				)}
			</div>

			<div className="flex flex-col gap-6 @4xl:flex-row">
				{/* Submissions table */}
				<div className="flex-1 min-w-0">
					{subsLoading ? (
						<div className="flex items-center justify-center py-8">
							<Loader />
						</div>
					) : subsError ? (
						<div
							role="alert"
							className="rounded-lg border border-kumo-danger/50 bg-kumo-danger/5 p-4 text-sm text-kumo-danger"
						>
							{i18n.show(subsError)}
						</div>
					) : submissions.length === 0 ? (
						<EmptyState
							icon={Envelope}
							title={i18n._({ id: "uNRdQ+", message: "No submissions" })}
							description={
								statusFilter
									? i18n._({ id: "A1nBzx", message: "No submissions match the current filter." })
									: i18n._({
											id: "zGSzIi",
											message: "This form hasn't received any submissions yet.",
										})
							}
						/>
					) : (
						<div className={TABLE_TRAY}>
							<table className="w-full table-fixed text-sm">
								<thead>
									<tr className="bg-kumo-elevated">
										<th className={`${TH} w-14`}>
											<span className="sr-only">
												{i18n._({ id: "RfFYKi", message: "Starred" })}
											</span>
										</th>
										<th className={`${TH} w-32 @max-xl:hidden`}>
											{i18n._({ id: "mYGY3B", message: "Date" })}
										</th>
										<th className={TH}>{i18n._({ id: "rdUucN", message: "Preview" })}</th>
										<th className={`${TH} w-28 @max-xl:hidden`}>
											{i18n._({ id: "uAQUqI", message: "Status" })}
										</th>
										{canManage && (
											<th className={`${TH} w-14`}>
												<span className="sr-only">
													{i18n._({ id: "7L01XJ", message: "Actions" })}
												</span>
											</th>
										)}
									</tr>
								</thead>
								<tbody>
									{submissions.map((sub) => {
										const previewValues = Object.entries(sub.data)
											.filter(([, v]) => typeof v === "string" && v.length > 0)
											.slice(0, 2)
											.map(([, v]) => String(v))
											.join(" / ");

										return (
											<tr
												key={sub.id}
												className={`cursor-pointer border-t border-kumo-line hover:bg-kumo-tint ${
													selectedSub?.id === sub.id ? "bg-kumo-tint" : ""
												}`}
												onClick={() => setSelectedSub(sub)}
											>
												<td className={TD}>
													{canManage ? (
														<Button
															variant="ghost"
															shape="square"
															size="sm"
															aria-label={
																sub.starred
																	? i18n._({ id: "R6QjaA", message: "Unstar" })
																	: i18n._({ id: "2vVR4f", message: "Star" })
															}
															aria-pressed={sub.starred}
															className="text-kumo-warning"
															onClick={(e: React.MouseEvent) => {
																e.stopPropagation();
																void handleToggleStar(sub);
															}}
														>
															<StarIcon
																className="h-4 w-4"
																weight={sub.starred ? "fill" : "regular"}
															/>
														</Button>
													) : (
														<span className="text-kumo-warning" aria-hidden="true">
															<StarIcon
																className="h-4 w-4"
																weight={sub.starred ? "fill" : "regular"}
															/>
														</span>
													)}
												</td>
												<td className={`${TD} whitespace-nowrap text-kumo-subtle @max-xl:hidden`}>
													{formatDate(sub.createdAt)}
												</td>
												<td className={TD}>
													<span className="block truncate">
														{previewValues || (
															<span className="text-kumo-subtle italic">
																{i18n._({ id: "N2S1rs", message: "Empty" })}
															</span>
														)}
													</span>
													<span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-kumo-subtle @xl:hidden">
														{formatDate(sub.createdAt)}
														<Badge
															variant={
																sub.status === "new"
																	? "success"
																	: sub.status === "archived"
																		? "default"
																		: "warning"
															}
														>
															{i18n._(STATUS_LABELS[sub.status])}
														</Badge>
													</span>
												</td>
												<td className={`${TD} @max-xl:hidden`}>
													<Badge
														variant={
															sub.status === "new"
																? "success"
																: sub.status === "archived"
																	? "default"
																	: "warning"
														}
													>
														{i18n._(STATUS_LABELS[sub.status])}
													</Badge>
												</td>
												{canManage && (
													<td
														className={`${TD} text-end`}
														onClick={(e: React.MouseEvent) => e.stopPropagation()}
													>
														<DropdownMenu>
															<DropdownMenu.Trigger
																render={
																	<Button
																		type="button"
																		variant="ghost"
																		shape="square"
																		icon={<DotsThree className="h-4 w-4" aria-hidden="true" />}
																		aria-label={i18n._({
																			id: "McLoBs",
																			message: "Submission actions",
																		})}
																	/>
																}
															/>
															<DropdownMenu.Content align="end">
																<DropdownMenu.Item
																	icon={<Eye className="h-4 w-4" aria-hidden="true" />}
																	onClick={() => void handleMarkRead(sub)}
																>
																	{sub.status === "new"
																		? i18n._({ id: "+s1J8k", message: "Mark as read" })
																		: sub.status === "read"
																			? i18n._({ id: "B495Gs", message: "Archive" })
																			: i18n._({ id: "taMw0Z", message: "Mark as new" })}
																</DropdownMenu.Item>
																<DropdownMenu.Separator />
																<DropdownMenu.Item
																	variant="danger"
																	icon={<Trash className="h-4 w-4" aria-hidden="true" />}
																	onClick={() => void handleDelete(sub)}
																>
																	{i18n._({ id: "cnGeoo", message: "Delete" })}
																</DropdownMenu.Item>
															</DropdownMenu.Content>
														</DropdownMenu>
													</td>
												)}
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}
				</div>

				{/* Detail panel */}
				{selectedSub && (
					<div className="w-full shrink-0 space-y-4 self-start rounded-xl border border-kumo-line bg-kumo-base p-4 @4xl:sticky @4xl:top-4 @4xl:w-80">
						<div className="flex items-center justify-between">
							<h3 className="font-semibold">
								{i18n._({ id: "WcVAO+", message: "Submission Detail" })}
							</h3>
							<Badge
								variant={
									selectedSub.status === "new"
										? "success"
										: selectedSub.status === "archived"
											? "default"
											: "warning"
								}
							>
								{i18n._(STATUS_LABELS[selectedSub.status])}
							</Badge>
						</div>
						<p className="text-xs text-kumo-subtle">{formatDateTime(selectedSub.createdAt)}</p>

						<dl className="space-y-2">
							{Object.entries(selectedSub.data).map(([key, value]) => (
								<div key={key}>
									<dt className="text-xs font-medium text-kumo-subtle">{key}</dt>
									<dd className="text-sm mt-0.5 break-words">{stringifyValue(value)}</dd>
								</div>
							))}
						</dl>

						{selectedSub.meta.country && (
							<p className="text-xs text-kumo-subtle">
								{i18n._({
									id: "yAB3Mn",
									message: "Country: {country}",
									values: { country: selectedSub.meta.country },
								})}
							</p>
						)}

						{selectedSub.notes && (
							<div>
								<dt className="text-xs font-medium text-kumo-subtle">
									{i18n._({ id: "1DBGsz", message: "Notes" })}
								</dt>
								<dd className="text-sm mt-0.5">{selectedSub.notes}</dd>
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}

// =============================================================================
// Dashboard Widget
// =============================================================================

function RecentSubmissionsWidget() {
	const i18n = usePluginI18n();
	const [forms, setForms] = React.useState<FormItem[]>([]);
	const [submissions, setSubmissions] = React.useState<SubmissionItem[]>([]);
	const [loading, setLoading] = React.useState(true);
	const [error, setError] = React.useState<ErrorText | null>(null);

	React.useEffect(() => {
		void (async () => {
			let failure: MessageDescriptor = FORMS_LOAD_FAILED;
			try {
				const formsRes = await apiFetch("forms/list");
				if (!formsRes.ok) {
					setError(formsLoadError(formsRes));
					return;
				}
				const formsData = await parseApiResponse<{ items: FormItem[] }>(formsRes);
				setForms(formsData.items);

				const latestForm = latestSubmittedForm(formsData.items);
				if (latestForm) {
					failure = SUBMISSIONS_LOAD_FAILED;
					const subsRes = await apiFetch("submissions/list", {
						formId: latestForm.id,
						limit: 5,
					});
					if (!subsRes.ok) {
						setError(submissionsLoadError(subsRes));
						return;
					}
					const subsData = await parseApiResponse<{
						items: SubmissionItem[];
					}>(subsRes);
					setSubmissions(subsData.items);
				}
			} catch {
				setError(failure);
			} finally {
				setLoading(false);
			}
		})();
	}, []);

	if (loading) {
		return (
			<div className="flex items-center justify-center py-4">
				<Loader />
			</div>
		);
	}

	if (error) {
		return <div className="text-center text-sm text-kumo-subtle py-4">{i18n.show(error)}</div>;
	}

	if (forms.length === 0) {
		return (
			<div className="text-center text-sm text-kumo-subtle py-4">
				{i18n._({ id: "ummmI9", message: "No forms configured" })}
			</div>
		);
	}

	if (submissions.length === 0) {
		return (
			<div className="text-center text-sm text-kumo-subtle py-4">
				{i18n._({ id: "uw7EDw", message: "No submissions yet" })}
			</div>
		);
	}

	const formMap = new Map(forms.map((f) => [f.id, f.name]));

	return (
		<div className="divide-y divide-kumo-line">
			{submissions.map((sub) => {
				const preview = Object.values(sub.data)
					.filter((v) => typeof v === "string" && v.length > 0)
					.slice(0, 1)
					.map(String)
					.join("");

				return (
					<div key={sub.id} className="flex items-center justify-between gap-3 py-2 text-sm">
						<div className="flex min-w-0 items-center gap-2">
							<Badge variant={sub.status === "new" ? "success" : "default"}>
								{i18n._(STATUS_LABELS[sub.status])}
							</Badge>
							<span className="truncate">
								{preview ||
									formMap.get(sub.formId) ||
									i18n._({ id: "be6D0D", message: "Submission" })}
							</span>
						</div>
						<span className="whitespace-nowrap text-kumo-subtle">{formatDate(sub.createdAt)}</span>
					</div>
				);
			})}
		</div>
	);
}

// =============================================================================
// Exports
// =============================================================================

export const pages: PluginAdminExports["pages"] = {
	"/": FormsListPage,
	"/submissions": SubmissionsPage,
};

export const widgets: PluginAdminExports["widgets"] = {
	"recent-submissions": RecentSubmissionsWidget,
};
