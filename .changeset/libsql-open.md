---
"@wazootech/worlds-libsql": patch
---

Fix clients failing with `malformed database schema` when several open an empty remote database at once. Opening a database no longer leaves a moment in which another client's new text misses the search index.
