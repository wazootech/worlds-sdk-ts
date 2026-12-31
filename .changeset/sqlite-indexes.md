---
"@wazootech/worlds-sqlite": patch
---

SQLite now looks up a predicate, an object, or both within a graph without scanning and sorting the graph. Existing files build the new indexes on first open. This can take time and requires additional disk space, and other processes that use the file may get "database is locked" until it finishes.
