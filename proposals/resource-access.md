# Resource-based access (OpenFGA-style relationships)

Tracks machanigroup/cms#148. Builds on custom roles (control-plane migration `008_custom_roles`) and doesn't replace them.

## Goal

Grant access to a resource rather than to a role: this person edits these entries, this team approves one company's News, an agency sees one campaign's entries. Access is inherited from organization to site to collection to folder to entry.

## Model

`packages/core/src/multisite/fga/model.fga` is the source of truth, in OpenFGA DSL (schema 1.1). `model.ts` holds the same model as data for the evaluator, and a unit test keeps the two in step.

One change from the draft in the issue: folders also define `publisher` and `approver` (direct, or from their parent). Without them, an entry inside a folder would lose the publishers and approvers of its collection, since `publisher from parent` would find nothing on a folder.

```mermaid
flowchart LR
  organization --> site --> collection --> entry
  collection --> folder --> entry
  site --> media_folder
  team -. "team#member" .-> organization & site & collection & folder & entry & media_folder
```

> [!NOTE]
> The OpenFGA server is a Go service and can't run on Workers without a paid container. The CMS keeps OpenFGA's model and API shape (Check, ListObjects, write and delete tuples, read) and evaluates the model itself. Moving to an OpenFGA server later needs no change to the model or the stored tuples.

## Storage

Control-plane migration `010_fga_tuples` adds `_emdash_fga_tuples`:

| Column                                           | Meaning                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `object_type`, `object_id`                       | The resource, such as `collection` and `{siteId}/posts`                                                    |
| `relation`                                       | `editor`, `viewer`, `publisher`, ...                                                                       |
| `subject_type`, `subject_id`, `subject_relation` | A person (`user:{id}`) or a userset (`team:{id}#member`); `subject_relation` is empty for a single subject |
| `org_id`, `site_id`                              | Where the object belongs; tuples go when the organization or site is deleted                               |
| `created_by`, `created_at`                       | Who wrote it and when                                                                                      |

The primary key covers the six tuple columns, which is the index Check reads. `idx_fga_tuples_subject` serves "what can this person reach", `(org_id, object_type)` and `(org_id, subject_type)` serve ListObjects, and the `org_id` and `site_id` indexes serve the admin lists and cleanup. `created_at` is an ISO 8601 string in UTC; the code always sets it, and the column default uses the same format.

Organization and site deletes cascade to their tuples through foreign keys (D1 and Postgres enforce them, and the Node SQLite driver turns `PRAGMA foreign_keys` on). Team ids aren't foreign keys, so deleting a team deletes its `team:{id}#member` tuples in the same transaction.

> [!IMPORTANT]
> Migration numbers: `010_fga_tuples` follows `009_plugin_store_listing_details` (fork #77, now on main). A release must contain 009 before 010.

### Object ids

Ids inside a site start with the site id, so the site an object belongs to never needs a lookup:

| Type                                   | Id                                    |
| -------------------------------------- | ------------------------------------- |
| `organization`, `site`, `team`, `user` | the row's id                          |
| `collection`                           | `{siteId}/{collectionSlug}`           |
| `folder`, `media_folder`               | `{siteId}/{folderId}`                 |
| `entry`                                | `{siteId}/{collectionSlug}/{entryId}` |

### Derived relations

Some relations follow from where an object is and are never stored, so they can't be forged: a site's `organization` (from `_emdash_sites.org_id`), a collection's and media folder's `site`, an entry's collection, and a team's `member` (from `_emdash_team_members`). Writing one is refused. A folder or entry `parent` is stored, must be in the same site, and is the only one the object has; a parent that sits below the object (a cycle) is refused. A unique partial index on `(object_type, object_id)` where `relation = 'parent'` enforces the one parent in the database, and `writeTuple` locks the organization's row (`SELECT ... FOR UPDATE` on Postgres) before the cycle check, so concurrent parent writes in one organization run one after another.

`writeTuple` itself checks that the subject belongs to the object's organization (a member, one of its teams, or another of its resources), so no writer depends on its caller for the organization boundary.

## Evaluation

`Check(user, relation, object)` follows the three OpenFGA rewrites: direct (stored tuples, including usersets such as `team:{id}#member`), computed usersets (`or editor`) and tuple-to-userset (`editor from parent`). It stops at depth 24 and on cycles, and either case answers no. Results and tuple reads are cached for the request. `ListObjects(user, relation, type)` checks the candidates: objects of that type named in the organization's tuples, plus any the caller passes, such as the collections a site has.

## Enforcement

Behind `multiSite.resourceAccess`, off by default.

- Tuples only ever add access, and only for people who already reach the site through their organization. With no tuples, every request behaves as before.
- A content request is matched to a relation (view to `viewer`, save to `editor`, create to `creator`, publish to `publisher`, approve to `approver`, delete to `deleter`) and checked on the entry when the request names one, otherwise on the collection. `creator` includes `editor`, and `deleter` includes `publisher`, so deleting needs `publisher` or `deleter`; `editor` alone can't delete.
- Only the entry sub-routes the CMS defines (publish, review, revisions, threads and so on) are opened by a grant. Anything else below an entry, including plugin editor extension routes, keeps the role check only. So does `terms`, which sets terms across the entry's whole translation group.
- A grant on an entry applies only when the request names the entry by its exact ID. Routes look an entry up by ID or slug, slug first for an ID that isn't ULID-shaped, so an identifier that is also another entry's slug gets no grant-based access. When Check allows it, the request runs at the built-in level the route needs (Contributor to view, Editor otherwise), as custom roles do. Nothing else is raised.
- The default is deny: no tuple, no extra access.

> [!NOTE]
> `viewer` can also post. Comment threads, revisions, preview links and the co-editing room take POSTs that map to view, and view runs as Contributor, so a viewer can start a comment thread on an entry they can see. Custom roles behave the same way. This is kept on purpose: commenting is part of reviewing. Granting a relation narrower than viewer for comments would need its own relation.

## Admin and API

- `/_emdash/api/multisite/orgs/{orgId}/access`: read, grant and revoke tuples for an organization's resources, and `check` with the path that explains the answer. Organization Admins and deployment Admins only. OAuth tokens are refused, as for every multi-site management route. Every grant and revoke is written to the audit log (`fga_tuple_write`, `fga_tuple_delete`).
- An **Access** section on the organization's page lists grants in a paged table and adds or removes people and teams on a site or collection.

## Custom roles

Custom-role assignments are never copied into tuples. A copy would outlive the role: unassigning or deleting it, removing an action, or giving the person a narrower site role wouldn't take the copied tuples back, and a team tuple would also reach people added to the team later. Custom roles stay in force and stay the only source of that access.

`mapCustomRolesToAccess` (and `GET /_emdash/api/multisite/orgs/{orgId}/access/import-roles`) reports what each assignment would map to, on collections: `viewer` for any grant, `creator` for create, `editor` for create and edit, `publisher` for publish and delete, `deleter` for delete, `approver` for approve. A relation is listed only when the role has every action enforcement gives it, so the mapping never allows more than the role. All collections (`*`) becomes the site's current collections. An organization-wide assignment maps on each active site where it applies today. Everything else (media and settings access, edit without create, publish without delete, sites where the person has their own site role) is reported as a gap. It writes nothing.

If an exact mapping is wanted later, it should be derived from the assignments at check time (as contextual tuples), not stored.

## Not yet done

- List filtering with ListObjects on the REST content lists (the known leak of draft titles in #63).
- Folders and media folders in the admin (the model and evaluator support them).
- Running the `.fga.yaml` tests with the OpenFGA CLI in CI.
- Measuring Check p95 with 100k tuples on Postgres.
