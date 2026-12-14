---
"emdash": minor
---

Adds two optional `admin` settings for the sign-in screens. `helpContact: { label, href? }` shows "Can't sign in? {label} with your name, your company and the email address you tried."; the label is plain text until `href` is set, and `href` must be a `mailto:` or `https:` address. `copyright` names the holder in "© {year} {copyright}. All rights reserved." Both are hidden when unset.

The admin build line now reports the commit of the site being built when `EMDASH_BUILD_COMMIT` or Cloudflare Workers Builds' `WORKERS_CI_COMMIT_SHA` is set (a hexadecimal hash, shortened to 8 characters), and EmDash's own commit otherwise. On a shared multi-site admin, `GET /_emdash/api/auth/mode` also returns the active sites' names (`sites`) for the sign-in page, read from the site table hostname routing already caches.
