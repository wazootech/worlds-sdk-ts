---
"@wazootech/worlds-cloudflare": patch
---

Cloudflare worlds take `embeddingModels`: every model's vectors share the one Vectorize index, padded with zeros to its width (`vectorizeDimensions`, default 1536) and kept apart by a `model_key` metadata tag and id suffix. Search picks models with `model` or `models` and fuses the lists by rank; deletes and reindex cover every model. Worlds configured with `embeddingService` are unchanged. Filtering on `model_key` needs a Vectorize metadata index on it.
