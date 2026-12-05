---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/auth": minor
---

Adds tasks, a **For me** inbox and content insights to the admin.

- **Tasks.** Assign work to someone who can edit the site's content: a title, a note, a due date, and optionally the entry it is about. Create one with **New task** in the header, or **Add task** from the tasks button beside **Publish**, which also shows how many open tasks the entry has. The assignee gets an in-app notification and an email; a reminder the day before the due date and once it is overdue; and the creator hears when it is done. Its creator, its assignee and Editors can change it. Migration `107_tasks` adds the `_emdash_tasks` table, and the new `tasks:create` (Contributor) and `tasks:manage` (Editor) permissions govern who creates and who changes anyone's tasks.
- **For me.** A new page lists the tasks assigned to you (overdue first, with a Done filter), unread mentions, reviews waiting for you and your drafts. On a multi-site deployment it covers every site you belong to.
- **Insights.** The dashboard shows drafts idle for 14 days, entries in review, entries published per week for 12 weeks, content not updated for six months, what's scheduled this week, and entries missing an SEO description or images missing alt text, plus open tasks by person. On a multi-site deployment, **Compare companies** shows the same counts per site.
- New routes: `GET/POST /_emdash/api/tasks`, `GET/PATCH/DELETE /_emdash/api/tasks/{id}`, `GET /_emdash/api/tasks/summary`, `GET /_emdash/api/tasks/assignees`, `GET /_emdash/api/for-me`, `GET /_emdash/api/dashboard/insights`, and on the admin host `GET /_emdash/api/multisite/for-me` and `GET /_emdash/api/multisite/insights`. New MCP tools: `task_list`, `task_create` and `task_update`.
