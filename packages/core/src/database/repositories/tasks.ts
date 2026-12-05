import { sql, type Kysely, type Selectable } from "kysely";
import { monotonicFactory } from "ulidx";

import type { Database, TaskTable } from "../types.js";
import { decodeCursor, encodeCursor, type FindManyResult } from "./types.js";

const ulid = monotonicFactory();

export type TaskStatus = "open" | "done";

export interface Task {
	id: string;
	title: string;
	description: string | null;
	status: TaskStatus;
	assigneeId: string | null;
	createdBy: string | null;
	/** A calendar date, YYYY-MM-DD. */
	dueDate: string | null;
	collection: string | null;
	entryId: string | null;
	locale: string | null;
	createdAt: string;
	updatedAt: string;
	completedAt: string | null;
	completedBy: string | null;
}

export interface TaskCreateInput {
	title: string;
	description?: string | null;
	assigneeId?: string | null;
	createdBy: string;
	dueDate?: string | null;
	collection?: string | null;
	entryId?: string | null;
	locale?: string | null;
}

export interface TaskUpdateInput {
	title?: string;
	description?: string | null;
	assigneeId?: string | null;
	dueDate?: string | null;
	status?: TaskStatus;
}

export interface TaskListFilter {
	status?: TaskStatus | "all";
	assigneeId?: string | null;
	createdBy?: string;
	collection?: string;
	entryId?: string;
	/** Open tasks due before this date (YYYY-MM-DD). */
	dueBefore?: string;
}

/**
 * How lists are ordered. `due` puts the earliest due date first and tasks
 * without one last, which also puts overdue tasks first; `recent` is newest
 * first.
 */
export type TaskOrder = "due" | "recent";

const NO_DUE_DATE = "9999-12-31";

function toTask(row: Selectable<TaskTable>): Task {
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		status: row.status === "done" ? "done" : "open",
		assigneeId: row.assignee_id,
		createdBy: row.created_by,
		dueDate: row.due_date,
		collection: row.collection,
		entryId: row.entry_id,
		locale: row.locale,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		completedAt: row.completed_at,
		completedBy: row.completed_by,
	};
}

export class TaskRepository {
	constructor(private db: Kysely<Database>) {}

	async create(input: TaskCreateInput, now = new Date().toISOString()): Promise<Task> {
		const row: Selectable<TaskTable> = {
			id: ulid(),
			title: input.title,
			description: input.description ?? null,
			status: "open",
			assignee_id: input.assigneeId ?? null,
			created_by: input.createdBy,
			due_date: input.dueDate ?? null,
			collection: input.collection ?? null,
			entry_id: input.entryId ?? null,
			locale: input.locale ?? null,
			created_at: now,
			updated_at: now,
			completed_at: null,
			completed_by: null,
			due_reminded_at: null,
			overdue_reminded_at: null,
		};
		await this.db.insertInto("_emdash_tasks").values(row).execute();
		return toTask(row);
	}

	async findById(id: string): Promise<Task | null> {
		const row = await this.db
			.selectFrom("_emdash_tasks")
			.selectAll()
			.where("id", "=", id)
			.executeTakeFirst();
		return row ? toTask(row) : null;
	}

	/**
	 * Applies `input` as `actorId`. Closing a task records who closed it and
	 * when; reopening clears both. A new due date or assignee re-arms the
	 * reminders.
	 */
	async update(
		id: string,
		input: TaskUpdateInput,
		actorId: string,
		now = new Date().toISOString(),
	): Promise<Task | null> {
		const current = await this.findById(id);
		if (!current) return null;
		const set: Partial<Selectable<TaskTable>> = { updated_at: now };
		if (input.title !== undefined) set.title = input.title;
		if (input.description !== undefined) set.description = input.description;
		if (input.assigneeId !== undefined && input.assigneeId !== current.assigneeId) {
			set.assignee_id = input.assigneeId;
			set.due_reminded_at = null;
			set.overdue_reminded_at = null;
		}
		if (input.dueDate !== undefined && input.dueDate !== current.dueDate) {
			set.due_date = input.dueDate;
			set.due_reminded_at = null;
			set.overdue_reminded_at = null;
		}
		if (input.status !== undefined && input.status !== current.status) {
			set.status = input.status;
			set.completed_at = input.status === "done" ? now : null;
			set.completed_by = input.status === "done" ? actorId : null;
		}
		await this.db.updateTable("_emdash_tasks").set(set).where("id", "=", id).execute();
		return this.findById(id);
	}

	async delete(id: string): Promise<boolean> {
		const result = await this.db
			.deleteFrom("_emdash_tasks")
			.where("id", "=", id)
			.executeTakeFirst();
		return Number(result.numDeletedRows ?? 0) > 0;
	}

	private filtered(filter: TaskListFilter) {
		let query = this.db.selectFrom("_emdash_tasks").selectAll();
		const status = filter.status ?? "open";
		if (status !== "all") query = query.where("status", "=", status);
		if (filter.assigneeId !== undefined) {
			query =
				filter.assigneeId === null
					? query.where("assignee_id", "is", null)
					: query.where("assignee_id", "=", filter.assigneeId);
		}
		if (filter.createdBy) query = query.where("created_by", "=", filter.createdBy);
		if (filter.collection) query = query.where("collection", "=", filter.collection);
		if (filter.entryId) query = query.where("entry_id", "=", filter.entryId);
		if (filter.dueBefore) {
			query = query
				.where("status", "=", "open")
				.where("due_date", "is not", null)
				.where("due_date", "<", filter.dueBefore);
		}
		return query;
	}

	/** One page of tasks matching `filter`. */
	async list(
		filter: TaskListFilter,
		options: { order: TaskOrder; limit: number; cursor?: string },
	): Promise<FindManyResult<Task>> {
		let page = this.filtered(filter);
		const dueKey = sql<string>`coalesce(due_date, ${NO_DUE_DATE})`;
		if (options.cursor) {
			const { orderValue, id } = decodeCursor(options.cursor);
			page =
				options.order === "due"
					? page.where((eb) =>
							eb.or([
								eb(dueKey, ">", orderValue),
								eb.and([eb(dueKey, "=", orderValue), eb("id", ">", id)]),
							]),
						)
					: page.where((eb) =>
							eb.or([
								eb("created_at", "<", orderValue),
								eb.and([eb("created_at", "=", orderValue), eb("id", "<", id)]),
							]),
						);
		}
		page =
			options.order === "due"
				? page.orderBy(dueKey, "asc").orderBy("id", "asc")
				: page.orderBy("created_at", "desc").orderBy("id", "desc");
		const rows = await page.limit(options.limit + 1).execute();
		const items = rows.map(toTask);
		if (items.length <= options.limit) return { items };
		items.length = options.limit;
		const last = items.at(-1)!;
		return {
			items,
			nextCursor: encodeCursor(
				options.order === "due" ? (last.dueDate ?? NO_DUE_DATE) : last.createdAt,
				last.id,
			),
		};
	}

	async count(filter: TaskListFilter): Promise<number> {
		const row = await this.filtered(filter)
			.clearSelect()
			.select((eb) => eb.fn.countAll<number | string>().as("count"))
			.executeTakeFirst();
		return Number(row?.count ?? 0);
	}

	/** Open tasks per assignee (null for unassigned), with how many of each are overdue. */
	async openByAssignee(
		today: string,
	): Promise<Array<{ assigneeId: string | null; open: number; overdue: number }>> {
		const rows = await this.db
			.selectFrom("_emdash_tasks")
			.select((eb) => [
				"assignee_id",
				eb.fn.countAll<number | string>().as("open"),
				eb.fn
					.sum<number | string | null>(
						eb
							.case()
							.when(eb.and([eb("due_date", "is not", null), eb("due_date", "<", today)]))
							.then(1)
							.else(0)
							.end(),
					)
					.as("overdue"),
			])
			.where("status", "=", "open")
			.groupBy("assignee_id")
			.execute();
		return rows
			.map((row) => ({
				assigneeId: row.assignee_id,
				open: Number(row.open ?? 0),
				overdue: Number(row.overdue ?? 0),
			}))
			.toSorted(
				(a, b) =>
					b.overdue - a.overdue ||
					b.open - a.open ||
					Number(a.assigneeId === null) - Number(b.assigneeId === null) ||
					(a.assigneeId ?? "").localeCompare(b.assigneeId ?? ""),
			);
	}

	/** Open tasks due on `date` that haven't had their "due tomorrow" reminder. */
	async dueWithoutReminder(date: string, limit: number): Promise<Task[]> {
		const rows = await this.db
			.selectFrom("_emdash_tasks")
			.selectAll()
			.where("status", "=", "open")
			.where("due_date", "=", date)
			.where("assignee_id", "is not", null)
			.where("due_reminded_at", "is", null)
			.orderBy("id")
			.limit(limit)
			.execute();
		return rows.map(toTask);
	}

	/** Open tasks due before `today` that haven't had their "overdue" reminder. */
	async overdueWithoutReminder(today: string, limit: number): Promise<Task[]> {
		const rows = await this.db
			.selectFrom("_emdash_tasks")
			.selectAll()
			.where("status", "=", "open")
			.where("due_date", "<", today)
			.where("assignee_id", "is not", null)
			.where("overdue_reminded_at", "is", null)
			.orderBy("id")
			.limit(limit)
			.execute();
		return rows.map(toTask);
	}

	async markReminded(ids: string[], kind: "due" | "overdue", now: string): Promise<void> {
		if (ids.length === 0) return;
		await this.db
			.updateTable("_emdash_tasks")
			.set(kind === "due" ? { due_reminded_at: now } : { overdue_reminded_at: now })
			.where("id", "in", ids)
			.execute();
	}

	/** Keeps the tasks about an entry deleted for good, without the link to it. */
	async unlinkEntry(collection: string, entryId: string): Promise<void> {
		await this.db
			.updateTable("_emdash_tasks")
			.set({ collection: null, entry_id: null, locale: null })
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.execute();
	}

	/** Keeps the tasks about a deleted collection's entries, without the links to them. */
	async unlinkCollection(collection: string): Promise<void> {
		await this.db
			.updateTable("_emdash_tasks")
			.set({ collection: null, entry_id: null, locale: null })
			.where("collection", "=", collection)
			.execute();
	}
}
