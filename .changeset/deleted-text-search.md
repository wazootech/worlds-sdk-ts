---
"@wazootech/worlds-cloudflare": patch
---

Keyword search no longer returns the text of a deleted fact. Its search row can stay until vector cleanup runs, so search now checks that the fact is still stored.
