---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-cloudflare": patch
---

`SHAPES_GRAPH` is now <https://schema.wazoo.dev/ShapesGraph>, and facts that only several graphs together entail are stored in <https://schema.wazoo.dev/DerivedGraph>. Shapes and inferred facts at the older addresses still work. Update every app that shares a database to 0.16.13 or later first: earlier versions don't check shapes at the new address, and don't remove inferred facts from it.
