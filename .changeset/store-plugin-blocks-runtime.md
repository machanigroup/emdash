---
"emdash": minor
"@emdash-cms/admin": minor
---

The internal plugin store can now install sandboxed plugins that aren't built into the CMS, so a company's Portable Text blocks reach its site without a CMS release.

When a site's admin installs such a plugin, the site downloads the approved release's bundle, checks it is the exact bundle the store read (by its SHA-256), keeps it in the site's own storage, and runs it in that site's sandbox. Plugins with their own admin code (`admin.entry` or an `admin.js`) still need a CMS release. A plugin ID the site already has from another source is never taken over. These plugins are recorded with the new `store` plugin source.

Approval now follows the release for these plugins: a new release of a plugin that isn't built in needs the deployment admin's approval again before anyone can install it. Sites that installed an earlier release keep running the bundle they installed, and still see the plugin in their store so they can remove it. The approval screen now lists each release's routes (marking public ones) and Portable Text blocks next to its permissions. New control-plane migration `009_plugin_store_listing_details` adds `routes` and `blocks` columns to `_emdash_plugin_store_listings`. Site databases are not changed.

The plugin's `admin.portableTextBlocks` appear in that site's editor only. Removing the plugin stops it and takes its blocks out of the slash menu; its bundle, settings and data stay on the site, and saved blocks stay in the content as plain JSON.

The editor also no longer offers blocks from a plugin that is disabled on the site.
