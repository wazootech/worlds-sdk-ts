---
"@wazootech/tools": patch
---

`searchWorld` returns 10 results by default, not the search index's 100. The model can still ask for up to 100 with `topK`.
