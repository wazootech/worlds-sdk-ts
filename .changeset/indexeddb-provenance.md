---
"@wazootech/worlds-indexeddb": patch
"@wazootech/worlds-sdk": patch
---

The IndexedDB store now keeps provenance records in the database, written in the same transaction as the quads, so they survive a reload and a failed commit leaves none. The SDK adds `planPatchProvenance` and a `recordingCommit` option on `RdfjsQuadStore` for stores that write records with their quads.
