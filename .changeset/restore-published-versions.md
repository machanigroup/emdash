---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/blocks": minor
"@emdash-cms/plugin-types": minor
"@emdash-cms/plugin-audit-log": minor
---

Adds a way to open and restore an earlier published version of an entry.

Revision pruning no longer deletes a revision that was published, so every published version stays available. Revisions record when they first went live, and the Revisions list marks earlier ones **Previously published**. Viewing a version now offers **Compare with current**, which shows its changes against the current version instead of the one before it.

**Restore** can publish the restored version straight away. The option appears only for users who may publish the entry. Over the API, send `{ "publish": true }` to `POST /_emdash/api/revisions/{revisionId}/restore`. This requires permission to edit the entry and to publish it.

#### For plugins

- A new `content:afterRevisionRestore` hook runs after an earlier version is restored. Its event carries the entry, the actor and the restored `revision` (`id`, `createdAt`, `publishedAt`). The hook requires the `content:read` capability.
- A Block Kit `content` link target takes an optional `revision`. The link opens that version read-only, compared with the current version.
- The Audit Log plugin records restores as **restored version from …** entries. Its history links each publish and each restore to the version it concerns. The multi-site **Audit history** page shows these entries with the date of the restored version.

#### Upgrading

Migration `099_revision_published_at` adds a nullable `published_at` column to `revisions`. For each entry, it marks the current live revision as published, using the time that revision was saved. Revisions published earlier were never recorded as published, so pruning still treats them as ordinary revisions.
