---
"emdash": patch
"@emdash-cms/cloudflare": patch
---

Fixes co-editing on multi-site deployments. Each site's entries now get their own rooms, so two sites whose entries share an ID no longer share one, and a room loads and saves its entry through its own site's database instead of the default site's. Each room save rechecks the editor's role on the site against the control plane, as requests on the site do.

`withEmDashRuntime()` takes an optional `{ siteId }` to run the callback as another active site of a multi-site deployment.

On Node.js, multi-site deployments now run no rooms, and their editors use single-editor mode, since the server's room connections can reach only one site's database.
