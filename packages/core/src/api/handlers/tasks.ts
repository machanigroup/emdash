import { hasPermission, type RoleLevel } from "@emdash-cms/auth";
import type { Kysely } from "kysely";

import { ContentRepository } from "../../database/repositories/content.js";
import {
	TaskRepository,
	type Task,
	type TaskListFilter,
	type TaskOrder,
	type TaskStatus,
} from "../../database/repositories/tasks.js";
import { InvalidCursorError } from "../../database/repositories/types.js";
import type { Database } from "../../database/types.js";
import { searchMentionableUsers } from "../../editorial/mentions.js";
import type { SiteServices } from "../../multisite/site-services.js";
import { calendarDate, type TaskEvent } from "../../tasks/notifications.js";
import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import { editorialMinRole } from "../authorize.js";
import { describeEntries, entryKey } from "../entry-titles.js";
import { ErrorCode } from "../errors.js";
import type { ApiResult } from "../types.js";

export interface TaskActor {
	id: string;
	role: RoleLevel;
}

export interface TaskPerson {
	id: string;
	name: string | null;
	avatarUrl: string | null;
}

export interface TaskEntry {
	collection: string;
	collectionLabel: string;
	id: string;
	locale: string | null;
	title: string;
}

export interface TaskView {
	id: string;
	title: string;
	description: string | null;
	status: TaskStatus;
	dueDate: string | null;
	/** Open and due before today (UTC). */
	overdue: boolean;
	assignee: TaskPerson | null;
	createdBy: TaskPerson | null;
	completedBy: TaskPerson | null;
	completedAt: string | null;
	/** The entry the task is about, or null when it has none or the entry is gone. */
	entry: TaskEntry | null;
	createdAt: string;
	updatedAt: string;
	can: { edit: boolean; delete: boolean };
}

export interface TaskListQuery {
	status: TaskStatus | "all";
	/** `me`, `unassigned`, or a user ID. */
	assignee?: string;
	createdBy?: string;
	collection?: string;
	entryId?: string;
	overdue?: boolean;
	order: TaskOrder;
	limit: number;
	cursor?: string;
}

export interface TaskCreateBody {
	title: string;
	description?: string | null;
	assigneeId?: string | null;
	dueDate?: string | null;
	entry?: { collection: string; id: string; locale?: string | null } | null;
}

export interface TaskUpdateBody {
	title?: string;
	description?: string | null;
	assigneeId?: string | null;
	dueDate?: string | null;
	status?: TaskStatus;
}

export interface TaskDeps {
	/** On a multi-site site, rechecks assignees with the control plane. */
	site?: SiteServices;
	now?: Date;
}

export interface TaskActionResult<T> {
	result: ApiResult<T>;
	/** Set when the action succeeded and people should be told. */
	events: TaskEvent[];
}

type Failure = Extract<ApiResult<never>, { success: false }>;

function fail(code: string, message: string): Failure {
	return { success: false, error: { code, message } };
}

async function run<T>(label: string, fn: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
	try {
		return await fn();
	} catch (error) {
		if (error instanceof InvalidCursorError) {
			return fail(ErrorCode.INVALID_CURSOR, error.message);
		}
		console.error(`[tasks] ${label} failed:`, error);
		return fail(ErrorCode.TASK_ERROR, `Failed to ${label}`);
	}
}

/** Whether `actor` may change `task`: its creator, its assignee, or anyone with tasks:manage. */
export function canEditTask(actor: TaskActor, task: Task): boolean {
	return (
		hasPermission(actor, "tasks:manage") ||
		task.createdBy === actor.id ||
		task.assigneeId === actor.id
	);
}

/** Whether `actor` may delete `task`: its creator, or anyone with tasks:manage. */
export function canDeleteTask(actor: TaskActor, task: Task): boolean {
	return hasPermission(actor, "tasks:manage") || task.createdBy === actor.id;
}

export async function findTaskPeople(
	db: Kysely<Database>,
	ids: Iterable<string | null>,
): Promise<Map<string, TaskPerson>> {
	const people = new Map<string, TaskPerson>();
	const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
	for (const batch of chunks(wanted, SQL_BATCH_SIZE)) {
		// oxlint-disable-next-line no-await-in-loop -- batches keep each query under the bound-parameter limit
		const rows = await db
			.selectFrom("users")
			.select(["id", "name", "avatar_url"])
			.where("id", "in", batch)
			.execute();
		for (const row of rows) {
			people.set(row.id, { id: row.id, name: row.name, avatarUrl: row.avatar_url });
		}
	}
	return people;
}

/** Shapes tasks for a response, with their people and entries. */
export async function toTaskViews(
	db: Kysely<Database>,
	actor: TaskActor,
	tasks: Task[],
	now: Date = new Date(),
): Promise<TaskView[]> {
	const today = calendarDate(now);
	const [people, entries] = await Promise.all([
		findTaskPeople(
			db,
			tasks.flatMap((task) => [task.assigneeId, task.createdBy, task.completedBy]),
		),
		describeEntries(
			db,
			tasks.flatMap((task) =>
				task.collection && task.entryId ? [{ collection: task.collection, id: task.entryId }] : [],
			),
		),
	]);
	const person = (id: string | null) => (id ? (people.get(id) ?? null) : null);
	return tasks.map((task) => {
		const entry =
			task.collection && task.entryId ? entries.get(entryKey(task.collection, task.entryId)) : null;
		return {
			id: task.id,
			title: task.title,
			description: task.description,
			status: task.status,
			dueDate: task.dueDate,
			overdue: task.status === "open" && task.dueDate !== null && task.dueDate < today,
			assignee: person(task.assigneeId),
			createdBy: person(task.createdBy),
			completedBy: person(task.completedBy),
			completedAt: task.completedAt,
			entry: entry
				? {
						collection: entry.collection,
						collectionLabel: entry.collectionLabel,
						id: entry.id,
						locale: entry.locale,
						title: entry.title,
					}
				: null,
			createdAt: task.createdAt,
			updatedAt: task.updatedAt,
			can: { edit: canEditTask(actor, task), delete: canDeleteTask(actor, task) },
		};
	});
}

/**
 * Checks that `assigneeId` can work on the site's content: an active account
 * with at least Contributor. On a multi-site site the control plane decides,
 * and a member who hasn't opened the site yet gets a copy of their account.
 */
async function checkAssignee(
	db: Kysely<Database>,
	assigneeId: string,
	site?: SiteServices,
): Promise<Failure | null> {
	if (site) {
		const roles = await site.refreshAccounts(db, [assigneeId]);
		if ((roles.get(assigneeId) ?? 0) >= editorialMinRole()) return null;
		return fail(ErrorCode.TASK_ASSIGNEE_INVALID, "That person can't work on this site's content");
	}
	const user = await db
		.selectFrom("users")
		.select(["role", "disabled"])
		.where("id", "=", assigneeId)
		.executeTakeFirst();
	if (user && user.disabled === 0 && user.role >= editorialMinRole()) return null;
	return fail(ErrorCode.TASK_ASSIGNEE_INVALID, "That person can't work on this site's content");
}

function listFilter(actor: TaskActor, query: TaskListQuery, today: string): TaskListFilter {
	const filter: TaskListFilter = { status: query.status };
	if (query.assignee === "me") filter.assigneeId = actor.id;
	else if (query.assignee === "unassigned") filter.assigneeId = null;
	else if (query.assignee) filter.assigneeId = query.assignee;
	if (query.createdBy) filter.createdBy = query.createdBy === "me" ? actor.id : query.createdBy;
	if (query.collection) filter.collection = query.collection;
	if (query.entryId) filter.entryId = query.entryId;
	if (query.overdue) filter.dueBefore = today;
	return filter;
}

export function handleTaskList(
	db: Kysely<Database>,
	actor: TaskActor,
	query: TaskListQuery,
	deps: TaskDeps = {},
): Promise<ApiResult<{ items: TaskView[]; nextCursor?: string; total: number }>> {
	return run("list tasks", async () => {
		const now = deps.now ?? new Date();
		const repo = new TaskRepository(db);
		const filter = listFilter(actor, query, calendarDate(now));
		const [page, total] = await Promise.all([
			repo.list(filter, { order: query.order, limit: query.limit, cursor: query.cursor }),
			repo.count(filter),
		]);
		return {
			success: true,
			data: {
				items: await toTaskViews(db, actor, page.items, now),
				...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
				total,
			},
		};
	});
}

export function handleTaskGet(
	db: Kysely<Database>,
	actor: TaskActor,
	id: string,
): Promise<ApiResult<{ task: TaskView }>> {
	return run("read the task", async () => {
		const task = await new TaskRepository(db).findById(id);
		if (!task) return fail(ErrorCode.NOT_FOUND, "Task not found");
		const [view] = await toTaskViews(db, actor, [task]);
		return { success: true, data: { task: view } };
	});
}

export async function handleTaskCreate(
	db: Kysely<Database>,
	actor: TaskActor,
	input: TaskCreateBody,
	deps: TaskDeps = {},
): Promise<TaskActionResult<{ task: TaskView }>> {
	const events: TaskEvent[] = [];
	const result = await run("create the task", async () => {
		const assigneeId = input.assigneeId ?? null;
		if (assigneeId) {
			const refused = await checkAssignee(db, assigneeId, deps.site);
			if (refused) return refused;
		}
		let entry: { collection: string; id: string; locale: string | null } | null = null;
		if (input.entry) {
			const collection = await db
				.selectFrom("_emdash_collections")
				.select("slug")
				.where("slug", "=", input.entry.collection)
				.executeTakeFirst();
			if (!collection) {
				return fail(
					ErrorCode.COLLECTION_NOT_FOUND,
					`Collection '${input.entry.collection}' not found`,
				);
			}
			const item = await new ContentRepository(db).findByIdOrSlug(
				input.entry.collection,
				input.entry.id,
				input.entry.locale ?? undefined,
			);
			if (!item) return fail(ErrorCode.NOT_FOUND, "Content not found");
			entry = { collection: input.entry.collection, id: item.id, locale: item.locale ?? null };
		}
		const task = await new TaskRepository(db).create(
			{
				title: input.title,
				description: input.description ?? null,
				assigneeId,
				createdBy: actor.id,
				dueDate: input.dueDate ?? null,
				collection: entry?.collection ?? null,
				entryId: entry?.id ?? null,
				locale: entry?.locale ?? null,
			},
			(deps.now ?? new Date()).toISOString(),
		);
		if (task.assigneeId) events.push({ kind: "task_assigned", task, actorId: actor.id });
		const [view] = await toTaskViews(db, actor, [task], deps.now);
		return { success: true, data: { task: view } };
	});
	return { result, events: result.success ? events : [] };
}

export async function handleTaskUpdate(
	db: Kysely<Database>,
	actor: TaskActor,
	id: string,
	input: TaskUpdateBody,
	deps: TaskDeps = {},
): Promise<TaskActionResult<{ task: TaskView }>> {
	const events: TaskEvent[] = [];
	const result = await run("update the task", async () => {
		const repo = new TaskRepository(db);
		const current = await repo.findById(id);
		if (!current) return fail(ErrorCode.NOT_FOUND, "Task not found");
		if (!canEditTask(actor, current)) {
			return fail(ErrorCode.FORBIDDEN, "You can't change this task");
		}
		const reassigned = input.assigneeId !== undefined && input.assigneeId !== current.assigneeId;
		if (reassigned && input.assigneeId) {
			const refused = await checkAssignee(db, input.assigneeId, deps.site);
			if (refused) return refused;
		}
		const updated = await repo.update(id, input, actor.id, (deps.now ?? new Date()).toISOString());
		if (!updated) return fail(ErrorCode.NOT_FOUND, "Task not found");
		if (reassigned && updated.assigneeId) {
			events.push({ kind: "task_assigned", task: updated, actorId: actor.id });
		}
		if (current.status === "open" && updated.status === "done") {
			events.push({ kind: "task_completed", task: updated, actorId: actor.id });
		}
		const [view] = await toTaskViews(db, actor, [updated], deps.now);
		return { success: true, data: { task: view } };
	});
	return { result, events: result.success ? events : [] };
}

export function handleTaskDelete(
	db: Kysely<Database>,
	actor: TaskActor,
	id: string,
): Promise<ApiResult<{ deleted: true }>> {
	return run("delete the task", async () => {
		const repo = new TaskRepository(db);
		const task = await repo.findById(id);
		if (!task) return fail(ErrorCode.NOT_FOUND, "Task not found");
		if (!canDeleteTask(actor, task)) {
			return fail(ErrorCode.FORBIDDEN, "You can't delete this task");
		}
		await repo.delete(id);
		return { success: true, data: { deleted: true } };
	});
}

export interface TaskSummary {
	open: number;
	overdue: number;
	/** Open tasks per person, the most overdue first. `person` is null for unassigned tasks. */
	byAssignee: Array<{ person: TaskPerson | null; open: number; overdue: number }>;
}

/** Open tasks on the site by person, and how many are overdue. */
export function handleTaskSummary(
	db: Kysely<Database>,
	deps: TaskDeps = {},
): Promise<ApiResult<TaskSummary>> {
	return run("summarize tasks", async () => {
		const rows = await new TaskRepository(db).openByAssignee(calendarDate(deps.now ?? new Date()));
		const people = await findTaskPeople(
			db,
			rows.map((row) => row.assigneeId),
		);
		return {
			success: true,
			data: {
				open: rows.reduce((sum, row) => sum + row.open, 0),
				overdue: rows.reduce((sum, row) => sum + row.overdue, 0),
				byAssignee: rows.map((row) => ({
					person: row.assigneeId
						? (people.get(row.assigneeId) ?? { id: row.assigneeId, name: null, avatarUrl: null })
						: null,
					open: row.open,
					overdue: row.overdue,
				})),
			},
		};
	});
}

/**
 * People a task can be assigned to, matched by display name: on a multi-site
 * site the organization's members who can work on its content, otherwise the
 * site's accounts with at least Contributor. Never includes email addresses.
 */
export function handleTaskAssignees(
	db: Kysely<Database>,
	query: string,
	deps: TaskDeps = {},
): Promise<ApiResult<{ items: TaskPerson[] }>> {
	return run("search assignees", async () => {
		const items = deps.site
			? await deps.site.searchMembers(query)
			: await searchMentionableUsers(db, query);
		return { success: true, data: { items } };
	});
}
