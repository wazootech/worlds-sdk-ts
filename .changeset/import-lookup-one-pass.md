---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-sqlite": patch
---

With provenance on, `RdfjsQuadStore` over a `SqliteStore` imports about 1.8 times as fast. It looks a commit's quads up in one query per 800 quads instead of one per quad, and computes each quad's ID once instead of twice. Any store passed to `RdfjsQuadStore` can do the same by adding the new optional `hasMany` method; one without it works as before. Imports with provenance off, the default, are unchanged.
