---
"@wazootech/worlds-cloudflare": patch
---

D1 multi-term lookups can now resume inside a term instead of reading its facts again. This reduces queries and rows read when matching many subjects or objects across all graphs in a standalone database or a shared database with world indexes.
