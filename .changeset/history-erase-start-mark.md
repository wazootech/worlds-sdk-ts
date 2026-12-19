---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-indexeddb": patch
---

Erasing a fact recorded before history started no longer breaks past states in memory and in IndexedDB. Before, `stateAt` could return a wrong state or not find a commit.
