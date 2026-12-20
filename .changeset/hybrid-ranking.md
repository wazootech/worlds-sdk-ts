---
"@wazootech/worlds-cloudflare": patch
---

Hybrid search ranks keyword and vector results on one scale. Before, a weak keyword match almost always came before the best vector match. Every hybrid result is now scored by its ranks with `scoreType: "rrf"`, and a result found by only one of the two searches scores at most 0.5, so check any `minScore` above that.
