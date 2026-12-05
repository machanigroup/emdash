import { z } from "zod";

import { cursorPaginationQuery, localeCode } from "./common.js";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

const dueDate = z
	.string()
	.regex(DATE_ONLY_RE, "Expected a date as YYYY-MM-DD")
	.refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Invalid date")
	.meta({ description: "A calendar date, YYYY-MM-DD" });

const taskTitle = z.string().trim().min(1).max(200);
const taskDescription = z.string().trim().max(5000);
const userId = z.string().min(1).max(64);
const taskStatus = z.enum(["open", "done"]);

export const taskListQuery = cursorPaginationQuery.extend({
	status: z.enum(["open", "done", "all"]).optional().default("open"),
	assignee: z
		.string()
		.min(1)
		.max(64)
		.optional()
		.meta({ description: "`me`, `unassigned`, or a user ID" }),
	createdBy: z.string().min(1).max(64).optional().meta({ description: "`me` or a user ID" }),
	collection: z.string().min(1).max(63).optional(),
	entryId: z.string().min(1).max(64).optional(),
	overdue: z
		.enum(["true", "false"])
		.optional()
		.transform((value) => value === "true")
		.meta({ description: "Only open tasks past their due date" }),
	order: z.enum(["due", "recent"]).optional().default("due").meta({
		description: "`due`: earliest due date first, tasks without one last. `recent`: newest first.",
	}),
});

export const taskCreateBody = z
	.object({
		title: taskTitle,
		description: taskDescription.nullish(),
		assigneeId: userId.nullish(),
		dueDate: dueDate.nullish(),
		entry: z
			.object({
				collection: z.string().min(1).max(63),
				id: z.string().min(1).max(200),
				locale: localeCode.nullish(),
			})
			.nullish()
			.meta({ description: "The entry the task is about" }),
	})
	.meta({ id: "TaskCreateBody" });

export const taskUpdateBody = z
	.object({
		title: taskTitle.optional(),
		description: taskDescription.nullish(),
		assigneeId: userId.nullish(),
		dueDate: dueDate.nullish(),
		status: taskStatus.optional(),
	})
	.refine((body) => Object.keys(body).length > 0, "Nothing to change")
	.meta({ id: "TaskUpdateBody" });

export const forMeQuery = z.object({
	limit: z.coerce.number().int().min(1).max(50).optional().default(20),
	tasks: z.enum(["open", "done"]).optional().default("open").meta({
		description:
			"Which of my tasks to list: open ones, overdue first, or done ones, the latest first",
	}),
});

const personSchema = z
	.object({ id: z.string(), name: z.string().nullable(), avatarUrl: z.string().nullable() })
	.meta({ id: "TaskPerson" });

export const taskSchema = z
	.object({
		id: z.string(),
		title: z.string(),
		description: z.string().nullable(),
		status: taskStatus,
		dueDate: z.string().nullable(),
		overdue: z.boolean(),
		assignee: personSchema.nullable(),
		createdBy: personSchema.nullable(),
		completedBy: personSchema.nullable(),
		completedAt: z.string().nullable(),
		entry: z
			.object({
				collection: z.string(),
				collectionLabel: z.string(),
				id: z.string(),
				locale: z.string().nullable(),
				title: z.string(),
			})
			.nullable(),
		createdAt: z.string(),
		updatedAt: z.string(),
		can: z.object({ edit: z.boolean(), delete: z.boolean() }),
	})
	.meta({ id: "Task" });

export const taskListResponseSchema = z
	.object({
		items: z.array(taskSchema),
		nextCursor: z.string().optional(),
		total: z.number().int(),
	})
	.meta({ id: "TaskListResponse" });

export const taskResponseSchema = z.object({ task: taskSchema }).meta({ id: "TaskResponse" });

export const taskSummaryResponseSchema = z
	.object({
		open: z.number().int(),
		overdue: z.number().int(),
		byAssignee: z.array(
			z.object({
				person: personSchema.nullable(),
				open: z.number().int(),
				overdue: z.number().int(),
			}),
		),
	})
	.meta({ id: "TaskSummaryResponse" });

export type TaskCreateBodyInput = z.infer<typeof taskCreateBody>;
export type TaskUpdateBodyInput = z.infer<typeof taskUpdateBody>;
