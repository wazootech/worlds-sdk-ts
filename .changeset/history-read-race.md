---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-sqlite": patch
---

`stateAt` in SQLite and libSQL no longer returns a wrong state when another commit lands while it reads. `replayHistory` takes an optional `settled` count, for stores that cannot read everything at one moment.
