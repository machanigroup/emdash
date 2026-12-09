---
"emdash": minor
"@emdash-cms/cloudflare": minor
---

Adds an optional `schemas` option to the `postgres()` and `hyperdrive()` database adapters that places EmDash's PostgreSQL tables in separate `content`, `auth`, `cms`, `plugins`, `audit`, `orgs`, `access`, `sites`, `store` and `media` schemas.

```ts
database: postgres({ connectionString: process.env.DATABASE_URL, schemas: true });
```

Without the option nothing changes: every table stays in the connection's current schema. With it, the role's `search_path` must list every mapped schema with `cms` first (`ALTER ROLE ... SET search_path = cms, content, auth, plugins, audit, orgs, access, sites, store, media, public`); startup fails with that statement when it does not. Set `searchPath: "connection"` on `postgres()` to set it per connection for local development. Fresh installs end with every table in its mapped schema, and new collection tables are created in the `content` schema. EmDash does not convert an existing single-schema installation. SQLite, libSQL and D1 ignore the option and log a warning.
