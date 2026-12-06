---
"emdash": minor
---

Adds the evaluator for resource-based access on multi-site deployments: Check (with the path that explains the answer) and ListObjects over the relationship tuples, following organization to site to collection, folder and entry. It denies by default, stops on cycles and deep chains, and caches per request. Nothing enforces it yet.
