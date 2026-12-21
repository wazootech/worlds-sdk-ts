---
"@wazootech/worlds-sqlite": patch
---

SQLite stores take `embeddingModels`: each model gets its own vec0 table at its own width (up to 8192, repeats allowed), and search picks models with `model` or `models`. Search scores are now on the contract's RRF scale with `scoreType: "rrf"` and a `mode`, so `minScore` works. Stores configured with `embeddingService` keep `chunks_vec` unchanged.
