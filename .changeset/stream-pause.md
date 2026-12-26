---
"@wazootech/worlds-sdk": patch
---

The streams that the stores return from `match()` have `pause()` and `resume()`, as Node.js streams do. A paused stream asks its store for nothing more, so a reader that has seen enough for now can go on later without reading anything twice.
