---
"emdash": minor
---

Adds Google sign-in for desktop apps that show the admin in their own web view. Set `desktopSignIn: { redirects: ["myapp://auth"] }` to the custom-scheme address the app registers. The app opens `/_emdash/api/auth/desktop/start?redirect=myapp://auth&state=<random>` in the system browser; after Google, the browser is sent to `myapp://auth?code=...&state=...` instead of being signed in. The app then posts the code and state from its web view to `/_emdash/api/auth/desktop/exchange` on the site's origin, which sets the normal session cookie (204 for JSON, or a redirect to the admin for a form post). Codes are single-use, last 60 seconds, are stored hashed and bound to the user and state; both routes are rate-limited and every code and exchange is recorded in the audit log. Off unless `redirects` lists at least one address; only custom schemes are accepted.
