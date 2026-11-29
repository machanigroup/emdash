---
"emdash": minor
"@emdash-cms/auth": minor
"@emdash-cms/admin": minor
"@emdash-cms/blocks": minor
"@emdash-cms/plugin-audit-log": minor
---

Adds **Roll back to this version** to the audit history, so a site's Admins can put an earlier published version back live from the row that recorded it.

The action appears on every publish, restore and rollback row of the Audit Log plugin's history page and of the multi-site **Audit history** page. A confirmation shows when the version was saved, who saved it, and how it differs from what's live now. Confirming restores the version and publishes it in one step; **Restore it as a draft instead** leaves the live site unchanged. On a rollback row, the action offers the version that rollback replaced. When a version was removed before published versions were kept, the action is disabled and says why.

Rolling back needs the new `content:rollback` permission, which only Admins hold, as well as permission to edit and publish the entry. Editors and authors don't see the action, and the server refuses them.

The Audit Log plugin records each rollback as **rolled back to the version from <date>** by the person who did it, with both the restored and the replaced version.

#### API

- `GET /_emdash/api/revisions/{revisionId}/rollback` returns the version, its author, what's live now and the collection's fields. `POST` to the same path rolls back. The body is `{ "publish"?: boolean, "overrideLock"?: boolean }`, and `publish` defaults to `true`.
- On a multi-site deployment, `GET` and `POST /_emdash/api/multisite/sites/{siteId}/revisions/{revisionId}/rollback` do the same on another site from the shared admin, without switching to it. They check the person's role on that site. A site they can't reach answers 404.
- The multi-site audit history entries gain `revisionId`, `replacedRevisionId` and `versionAvailable`.

#### For plugins

- The `content:afterRevisionRestore` event has an optional `rollback` field (`replacedRevisionId`, `publish`) when the restore was a rollback.
- A Block Kit `content` link target takes an optional `rollback` flag alongside `revision`. The admin opens that entry with the rollback confirmation.
- Block Kit `link` elements take an optional `disabledReason`. The link then shows as unavailable, with the reason beside it.

#### Upgrading

The Audit Log plugin now also declares `content:revisions:read`, which it uses to check that a version still exists. Sites that installed the plugin from the marketplace are asked to approve the new capability when they update it.
