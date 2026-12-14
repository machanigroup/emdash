---
"emdash": minor
---

A pending organization invitation can now carry site roles and extra access besides its company role. Both are applied when the person first signs in and the invitation becomes a membership; a site that has left the company, or a grant whose resource is gone, is skipped and named in the `org_invite_accept` audit entry. Cancelling an invitation forgets them.

This adds control-plane migration `011_invite_access`, which creates `_emdash_org_invite_sites`, `_emdash_org_invite_grants` and `_emdash_invitation_requests` (answers kept for idempotent invitation calls). With a Postgres schema map, the three tables go in the `orgs` schema.
