---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-indexeddb": patch
---

On IndexedDB, `erase` is now one transaction. Another tab that writes during an erase can no longer make a past state unreadable, and a tab closed partway leaves the facts either whole or gone. It also erases facts outside the SDK's `include`/`exclude` filter and facts that have no quad ID. `RdfjsQuadStore` takes an optional `erase` for a durable store that does the whole erase itself; a `HistoryLog` used with it no longer needs `forget`.
