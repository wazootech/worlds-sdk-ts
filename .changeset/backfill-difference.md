---
"@wazootech/worlds-cloudflare": patch
---

`backfillInference` writes only the inferred facts that are missing and removes only those that no longer follow. Before, it deleted and wrote all of them again. A run that finds nothing to change writes nothing. The `derivedRemoved` of its report now counts only facts that no longer follow, so it is 0 for such a run.
