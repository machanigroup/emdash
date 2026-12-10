---
"emdash": patch
---

Polishes the pages the browser shows during a desktop app sign-in. The confirmation, its outcomes and a new page after Continue share one centred card in light and dark mode, with the app's name and a monogram, the account on its own line, and 44px buttons. The primary button uses `admin.accentColor` when it is set, and `admin.logo` shows when it is a base64 image data URI (other logos fall back to the monogram, since the pages make no requests).

Continue now answers with a page that opens the app through a meta refresh and offers an **Open** link, instead of a 303 redirect that left the confirmation and its buttons on screen. That page sends no referrer; the pages still run no scripts and keep their strict Content-Security-Policy.
