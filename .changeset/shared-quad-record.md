---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-postgres": patch
"@wazootech/worlds-indexeddb": patch
---

The sqlite, postgres and indexeddb stores now share one payload codec, which the sdk exports from `./quad-store` as `toQuadRecord` and `fromQuadRecord`. Every store now writes a value holding U+0000 escaped, as postgres already did, and still reads every payload older versions wrote.
