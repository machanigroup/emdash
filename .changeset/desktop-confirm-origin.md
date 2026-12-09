---
"emdash": patch
---

Desktop sign-in: the confirmation page in the browser no longer answers Continue with CSRF_REJECTED. The page was served with `Referrer-Policy: no-referrer`, under which browsers send `Origin: null` on its form POST; it is now `same-origin`.
