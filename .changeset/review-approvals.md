---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds a review cycle with per-site approvals. In Settings, Reviews, a site sets how many distinct approvals an entry needs before it can be published or scheduled (0 to 5, default 0, which keeps today's behaviour), which roles may approve, optional named reviewers per collection, and whether people may approve their own work (off by default).

Writers use **Submit for review**; reviewers use **Approve** or **Request changes**, whose reason is posted as an editorial comment thread on the entry. Approvals belong to the draft that was reviewed: any later edit means it needs approving again. The editor shows the review status and who has approved so far, and **Needs my review** lists the entries waiting for you.

The rule is enforced on the server: publishing or scheduling through the REST API, the visual editor, MCP and plugins fails with `REVIEW_REQUIRED` (HTTP 422) until enough approvals are in, and a scheduled entry edited after its approvals is unscheduled with a rejection notice instead of going live. Submit, approve, request changes and each publish on a site that requires approvals are written to the audit log. Reviewers are emailed when an entry is submitted, and authors when it is approved or sent back, when the site has an email provider.

New migration `105_review_approvals` adds the `_emdash_review_requests` and `_emdash_review_approvals` tables.
