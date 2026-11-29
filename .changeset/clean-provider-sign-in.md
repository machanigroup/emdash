---
"@emdash-cms/admin": patch
---

Fixes admin text showing raw placeholders such as `{brandSiteName}` or `{0}` when a message is missing from the compiled translation catalog. The fallback text is now interpolated, so the sign-in, invitation and other screens show the actual name or value.

The providers-only sign-in page of a multi-site admin now shows only the logos from `admin.loginLogos` (still rotating) and the sign-in buttons. The visible title, the list of company names and the access help are gone; the page keeps a "Sign in" heading for screen readers. Without `loginLogos`, the page shows the single brand logo as before.
