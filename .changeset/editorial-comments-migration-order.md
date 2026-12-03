---
"emdash": patch
---

Brings in EmDash 1.7.0. Its editorial comments migration is registered as `103_editorial_comments` instead of upstream's `099_editorial_comments`, so it sorts after this fork's own `099`–`102` migrations. Databases that already ran those migrations apply only `103_editorial_comments` on upgrade; a new database applies every migration in order. No manual step is needed.
