---
"@emdash-cms/admin": patch
---

Site health, Audit history, People and the Group library no longer spin forever when the server does not answer. Their requests, and the Deployment Admin access check in front of Site health and Audit history, give up after 15 seconds and show what failed, why, and a Try again button. A timed-out request is not retried on its own. The error no longer repeats its title as its description, and a failed access check says so instead of showing Access denied.
