---
"emdash": patch
---

Fixes `astro dev` on Cloudflare returning 500 for every EmDash route with "Cannot read properties of undefined (reading 'states')" in a site installed from npm. EmDash now pre-bundles `@lingui/message-utils/compileMessage` for the Workers dev runtime, because the CommonJS `moo` lexer it imports cannot be loaded unbundled in workerd.
