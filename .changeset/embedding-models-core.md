---
"@wazootech/worlds-sdk": patch
---

Add `EmbeddingModel` and `modelKey` for worlds with several embedding models of any width, `embeddingModels` in `chunkAndEmbedQuads`, `model` / `models` on search requests, `model` on results and reindex requests, and `fuseRanks` to merge any number of ranked lists. `FakeEmbeddingService` takes a width. Stores adopt these in later releases (#411).
