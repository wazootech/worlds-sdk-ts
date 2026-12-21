---
"@wazootech/worlds-cloudflare": patch
---

Worlds with `embeddingModels` write the first model's vector to `chunks.vector` again. worlds-api uses that column to find the chunks whose vectors its cleanup deletes; 0.16.8 left it empty for these worlds.
