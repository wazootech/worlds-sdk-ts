---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-indexeddb": patch
"@wazootech/worlds-cloudflare": patch
---

Provenance is now off in every store unless the SDK is created with `provenance: { enabled: true }`, including `createMemoryWorldsSdk`, `RdfjsQuadStore` and `createIndexeddbWorldsSdk`. While it is off, `provenance()` rejects with "Provenance is not configured." and every history call with "History is not configured: turn on provenance."; IndexedDB history now survives reopening the database.
