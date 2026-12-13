# EmDash Plugins Demo

This demo showcases EmDash's plugin system with plugins that demonstrate the hook architecture.

## Plugins Included

> [!NOTE]
> The Audit Log and Webhook Notifier plugins moved to [machanigroup/emdash-plugins](https://github.com/machanigroup/emdash-plugins) (`@machanigroup/emdash-plugin-audit-log` and `@machanigroup/emdash-plugin-webhook-notifier`), so this demo no longer includes them.

### 1. Embeds Plugin (`@emdash-cms/plugin-embeds`)

Provides Portable Text block types for embedding external content.

- **Features:**
  - YouTube, Vimeo, Twitter/X, Bluesky, Mastodon embeds
  - Link previews (Open Graph)
  - GitHub Gist embeds

### 2. API Test Plugin (`@emdash-cms/plugin-api-test`)

Exercises all v2 plugin APIs for testing.

- **Features:**
  - Routes for each plugin API (kv, storage, content, media, http)
  - Combined `test/all` route

## Running the Demo

```bash
# Install dependencies
pnpm install

# Seed sample content
pnpm seed

# Start development server
pnpm dev

# Open browser
open http://localhost:4321
```

## Testing Plugin Hooks

1. Open the admin at `http://localhost:4321/_emdash/admin`
2. Create a new post with a title like "Hello World! Testing Plugins"
3. Watch the console output to see the API Test plugin's hooks executing.
