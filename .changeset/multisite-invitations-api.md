---
"emdash": minor
---

Adds the multi-site invitations API on the admin host, for giving one person access to one company in a single repeat-safe call (the IT team's Console uses it):

- `PUT /_emdash/api/multisite/invitations/{email}` creates or updates the person's company role, site roles, extra access and teams, keyed by company and lowercased email. It takes an `Idempotency-Key` (answers kept 24 hours) and `If-Match`, and answers 201 when it created something.
- `GET /_emdash/api/multisite/invitations` lists pending, expired or member entries across the companies the caller manages; `GET` and `DELETE /multisite/invitations/{email}?orgId=` read and revoke one, and `POST .../resend` renews and emails it again.

It reuses the member, invitation, site role, team and grant handlers, so the last-admin guard and their audit entries still apply, and adds one summary audit entry per call (`invitation_upsert`, `invitation_resend`, `invitation_revoke`). Group admin can never be given, addresses outside `multiSite.signInDomains` are refused, and each token may make 60 writes a minute, 600 an hour and 120 reads a minute. See the new "Multi-site invitations API" reference page.

`handleAddMember` takes an optional `notify: false` to add or invite without an email.
