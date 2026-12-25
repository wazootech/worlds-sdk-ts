---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-cloudflare": patch
---

SHACL shapes at `https://schema.wazoo.dev/ShapesGraph` are enforced like those at `https://wazoo.dev/ns/worlds#shapes`, and together with them. The new `SHAPES_GRAPHS` export lists both addresses. Inferred facts stored at `https://schema.wazoo.dev/DerivedGraph` are removed when they no longer follow, like those at `https://wazoo.dev/ns/reasoner#derived`. The older addresses are still the ones written.
