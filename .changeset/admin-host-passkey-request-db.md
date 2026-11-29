---
"emdash": patch
---

Fixes passkey routes hanging on a shared multi-site admin host. Listing, adding, and signing in with a passkey on the admin host checked the session on the worker-wide control-plane connection, which on Cloudflare Workers with a connection-backed database such as PostgreSQL over Hyperdrive belongs to an earlier request, so the request never answered. Admin-host requests now check the session on the control-plane connection opened for the request.
